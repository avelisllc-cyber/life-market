import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabaseClient';
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import type {
  ChatMessage,
  CustomerReviewData,
  ImageAttachment,
  LifeMarketNotification,
  PaymentStatus,
  ProofPhoto,
  SavedAddressData,
  ServiceProof,
} from '@/lib/lifeMarket';
import { maskContactDetails } from '@/lib/lifeMarket';
import {
  CHAT_PHOTO_BUCKET,
  chatPhotoPath,
  normalizeAttachments,
  readPhotoForUpload,
  uploadPrivatePhoto,
} from '@/lib/lifemarket/photo-storage';
import { BOOKING_COLUMNS, forPro, PRO_BOOKING_COLUMNS } from '@/lib/lifemarket/pro-bookings';
import { isLegacyDemoBooking, isOwnPendingPaymentBooking, isResolvedBookingConflict, isProofNotification, SLOT_CONFLICT_MESSAGE } from '@/lib/lifemarket/booking-display';
import {
  checklistSequence,
  flushPendingChecklists,
  queueOldChecklistMarks,
  withPendingChecklists,
} from '@/lib/lifemarket/checklist-sync';
import {
  ALL_WEEKDAYS,
  type BlockedDate,
  type ProAvailability,
} from '@/lib/lifemarket/availability';

export interface PublicReview {
  providerId: string;
  name: string;
  rating: number;
  date: string;
  text: string;
}

export interface DataServiceResult<T = undefined> {
  ok: boolean;
  data?: T;
  error?: string;
  // True when the database rejected the booking because the Pro slot is taken or blocked.
  conflict?: boolean;
  mode: 'supabase' | 'local';
}

function isSlotConflict(error: { message?: string } | null | undefined): boolean {
  const message = error?.message ?? '';
  return message.includes('pro_slot_taken') ||
    message.includes('pro_slot_blocked') ||
    message.includes('bookings_pro_slot_unique');
}

const BOOKING_NOT_AVAILABLE_MESSAGE = 'Booking is not available to this account.';

const isBookingNotAvailableError = (message: string | undefined): boolean =>
  (message ?? '').trim().replace(/\.$/, '') === BOOKING_NOT_AVAILABLE_MESSAGE.replace(/\.$/, '');

export interface BookingData {
  id?: string;
  code: string;
  providerId: string;
  providerName: string;
  businessName: string;
  category: string;
  date: string;
  timeSlot: string;
  alternateDate: string;
  alternateTimeSlot: string;
  hours: number;
  addOns: string[];
  totalAmount: number;
  status:
    | 'Pending Pro Confirmation'
    | 'Confirmed'
    | 'Pending confirmation'
    | 'Completed'
    | 'Cancelled';
  createdAt: string;
  cslbLicenseNumber?: string;
  messages: ChatMessage[];
  acceptedDate?: string;
  acceptedTimeSlot?: string;
  preChecklist: Array<{ id: string; label: string; completed: boolean }>;
  postChecklist: Array<{ id: string; label: string; completed: boolean }>;
  cslbNoticeAcknowledged?: boolean;
  legalAcceptedAt?: string;
  legalVersion?: string;
  serviceProof?: ServiceProof;
  /** True when `serviceProof` was just read in full from the database. */
  proofsFromServer?: boolean;
  proofLockedAt?: string;
  customerName?: string;
  customerEmail?: string;
  customerId?: string;
  customerAddress?: string;
  customerCity?: string;
  customerZip?: string;
  savedAddressId?: string;
  customerRating?: number;
  customerReview?: string;
  baseAmount?: number;
  addOnsAmount?: number;
  platformFee?: number;
  customerPlatformFee?: number;
  protectionFee?: number;
  proPayout?: number;
  commissionRate?: number;
  commissionAmount?: number;
  proPayoutAmount?: number;
  paymentMode?: 'stripe' | 'stripe_test' | 'preview';
  paymentStatus?: PaymentStatus;
  pendingPayment?: boolean;
  holdExpiresAt?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancellationFee?: number;
  refundedAt?: string;
  refundedAmount?: number;
  proCompletedAt?: string;
  customerCompletedAt?: string;
  completedAt?: string;
  paymentReceiptSentAt?: string;
}

export interface RemoteBookingMessage extends ChatMessage {
  bookingCode: string;
}

const BOOKINGS_KEY = 'life-market-bookings';
const REVIEWS_KEY = 'life-market-customer-reviews';
const BOOKING_CONFLICTS_KEY = 'life-market-booking-sync-conflicts';
const bookingSaves = new Map<string, Promise<DataServiceResult<BookingData>>>();
const bookingSlots = new Map<string, Promise<void>>();
const customerDataSyncs = new Map<string, Promise<DataServiceResult>>();
const bookingLoads = new Map<string, Promise<DataServiceResult<BookingData[]>>>();

export function getDataMode(): 'supabase' | 'local' {
  return isSupabaseConfigured ? 'supabase' : 'local';
}

export function readLocalBookings(): BookingData[] {
  if (typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(BOOKINGS_KEY) ?? '[]');
    return Array.isArray(value) ? (value as BookingData[]) : [];
  } catch {
    return [];
  }
}

export function writeLocalBookings(bookings: BookingData[], dispatchChange = true): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(BOOKINGS_KEY, JSON.stringify(bookings));
  if (dispatchChange) {
    window.dispatchEvent(new CustomEvent('life-market:bookings-change'));
  }
}

function readLocalRecords<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

function writeLocalRecords<T>(key: string, records: T[]): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(key, JSON.stringify(records));
}

function clearResolvedConflicts(userId: string, bookings: BookingData[]): void {
  const resolved = new Set(bookings.filter((booking) =>
    isResolvedBookingConflict(booking) || isOwnPendingPaymentBooking(booking, userId))
    .map((booking) => `${userId}:${booking.code}`));
  if (resolved.size === 0) return;
  const conflicts = readLocalRecords<string>(BOOKING_CONFLICTS_KEY);
  const remaining = conflicts.filter((key) => !resolved.has(key));
  if (remaining.length !== conflicts.length) writeLocalRecords(BOOKING_CONFLICTS_KEY, remaining);
}

function bookingCustomerMatch(booking: BookingData, userId: string | null, userEmail: string | undefined): boolean {
  const customerId = booking.customerId;
  if (!customerId) return true;
  if (customerId === userId) return true;
  const email = userEmail ? userEmail.toLowerCase() : undefined;
  if (email && customerId === email) return true;
  return false;
}

export function filterLocalBookingsForUser(
  bookings: BookingData[],
  userId: string | null,
  userEmail: string | undefined,
): BookingData[] {
  return bookings.filter((booking) => bookingCustomerMatch(booking, userId, userEmail));
}

function conflictKeyFor(userId: string, code: string): string {
  return `${userId}:${code}`;
}

export function removeBookingConflict(userId: string, code: string): void {
  const key = conflictKeyFor(userId, code);
  const conflicts = readLocalRecords<string>(BOOKING_CONFLICTS_KEY);
  if (!conflicts.includes(key)) return;
  writeLocalRecords(BOOKING_CONFLICTS_KEY, conflicts.filter((existing) => existing !== key));
}

/**
 * Drop cached bookings that belong to another account (or no longer match the
 * signed-in user's email) so a foreign/foreign-customer booking can never be
 * re-synced or re-trigger a sync conflict for this account. Bookings without a
 * customerId are left in place: they are claimed by whoever signs in next.
 */
export function scopeLocalBookingsToUser(userId: string | null, userEmail: string | undefined): void {
  if (typeof window === 'undefined' || !userId) return;
  const current = readLocalBookings();
  const scoped = filterLocalBookingsForUser(current, userId, userEmail);
  if (scoped.length !== current.length) writeLocalBookings(scoped, true);
}

async function authenticatedContext() {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) return null;
  // Every read of the database comes through here, so older ticks are queued
  // before a database copy can replace the saved bookings.
  queueOldChecklistMarks(data.session.user.id);
  return { supabase, userId: data.session.user.id, userEmail: data.session.user.email };
}

/** Sends the signed-in account's waiting checklist ticks. */
export async function saveChecklists(): Promise<void> {
  const context = await authenticatedContext();
  if (context) await flushPendingChecklists(context.supabase, context.userId);
}

export function toLocalRow(row: Record<string, unknown>, index: number): BookingData {
  const rawId = typeof row.id === 'string' ? row.id.trim() : '';
  const createdAt = String(row.created_at ?? new Date().toISOString());
  const id = rawId || `booking-legacy-${String(row.created_at ?? 'record')}-${index}`;
  const rawCode = typeof row.code === 'string' ? row.code.trim() : '';
  const selectedPackage = (row.selected_package ?? {}) as Record<string, unknown>;
  const checklist = (row.checklist_state ?? {}) as {
    preChecklist?: BookingData['preChecklist'];
    postChecklist?: BookingData['postChecklist'];
    serviceProof?: ServiceProof;
  };
  const statusMap: Record<string, BookingData['status']> = {
    pending: 'Pending Pro Confirmation',
    pending_payment: 'Pending Pro Confirmation',
    confirmed: 'Confirmed',
    pending_confirmation: 'Pending confirmation',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };

  return {
    id,
    code: rawCode || `LM-2026-${id}`,
    providerId: String(row.provider_id ?? ''),
    providerName: String(row.provider_name ?? 'LifeCrew Pro'),
    businessName: String(row.provider_name ?? ''),
    customerId: row.customer_id ? String(row.customer_id) : undefined,
    customerName: row.customer_name ? String(row.customer_name) : undefined,
    customerEmail: row.customer_email ? String(row.customer_email) : undefined,
    customerAddress: row.customer_address ? String(row.customer_address) : undefined,
    customerCity: row.customer_city ? String(row.customer_city) : undefined,
    customerZip: row.customer_zip ? String(row.customer_zip) : undefined,
    savedAddressId: row.saved_address_id ? String(row.saved_address_id) : undefined,
    customerRating: typeof row.customer_rating === 'number'
      ? row.customer_rating
      : undefined,
    customerReview: row.customer_review ? String(row.customer_review) : undefined,
    baseAmount: Number(row.base_amount ?? 0),
    addOnsAmount: Number(row.addons_amount ?? 0),
    platformFee: Number(row.platform_fee ?? 0),
    customerPlatformFee: Number(row.customer_platform_fee ?? 0),
    protectionFee: Number(row.protection_fee ?? 0),
    proPayout: Number(row.pro_payout ?? 0),
    commissionRate: row.applied_commission_rate == null ? undefined : Number(row.applied_commission_rate),
    commissionAmount: row.commission_amount == null ? undefined : Number(row.commission_amount),
    proPayoutAmount: row.pro_payout_amount == null ? undefined : Number(row.pro_payout_amount),
    paymentMode: row.payment_mode === 'stripe' || row.payment_mode === 'stripe_test' || row.payment_mode === 'preview' ? row.payment_mode : undefined,
    paymentStatus: typeof row.payment_status === 'string'
      ? row.payment_status as PaymentStatus
      : 'pending',
    pendingPayment: row.status === 'pending_payment',
    holdExpiresAt: typeof row.hold_expires_at === 'string' ? row.hold_expires_at : undefined,
    cancelledAt: row.cancelled_at ? String(row.cancelled_at) : undefined,
    cancelledBy: row.cancelled_by ? String(row.cancelled_by) : undefined,
    cancellationFee: Number(row.cancellation_fee ?? 0),
    refundedAt: row.refunded_at ? String(row.refunded_at) : undefined,
    refundedAmount: Number(row.refunded_amount ?? 0),
    proCompletedAt: row.pro_completed_at ? String(row.pro_completed_at) : undefined,
    customerCompletedAt: row.customer_completed_at ? String(row.customer_completed_at) : undefined,
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
    paymentReceiptSentAt: row.payment_receipt_sent_at ? String(row.payment_receipt_sent_at) : undefined,
    cslbLicenseNumber: row.cslb_license_number
      ? String(row.cslb_license_number)
      : undefined,
    category: String(row.category ?? ''),
    date: String(row.preferred_date ?? row.service_date ?? ''),
    timeSlot: String(row.preferred_time_slot ?? 'morning'),
    alternateDate: String(row.alternate_date ?? ''),
    alternateTimeSlot: String(row.alternate_time_slot ?? ''),
    hours: Number((selectedPackage.hours as number) ?? 2),
    addOns: Array.isArray(row.add_ons)
      ? (row.add_ons as unknown[]).map((item) => String(item))
      : [],
    totalAmount: Number(row.total_amount ?? 0),
    status: statusMap[String(row.status)] ?? 'Pending Pro Confirmation',
    createdAt,
    messages: [],
    acceptedDate: row.accepted_date ? String(row.accepted_date) : undefined,
    acceptedTimeSlot: row.accepted_time_slot
      ? String(row.accepted_time_slot)
      : undefined,
    preChecklist: checklist.preChecklist ?? [],
    postChecklist: checklist.postChecklist ?? [],
    serviceProof: checklist.serviceProof ?? {},
    proofLockedAt: row.proof_locked_at ? String(row.proof_locked_at) : undefined,
    cslbNoticeAcknowledged: Boolean(row.cslb_notice_acknowledged),
    legalAcceptedAt: row.legal_accepted_at ? String(row.legal_accepted_at) : undefined,
    legalVersion: row.legal_version ? String(row.legal_version) : undefined,
  };
}

type BookingRecord = Record<string, unknown>;

/**
 * Adds the customer's own email and saved address to their booking rows. They
 * are needed to resume an unpaid booking, and the browser cannot select them.
 */
async function withOwnContacts(
  supabase: NonNullable<ReturnType<typeof getSupabaseClient>>,
  userId: string,
  rows: BookingRecord[]
): Promise<{ data: BookingRecord[]; error: { message: string } | null }> {
  if (!rows.some((row) => row.customer_id === userId)) return { data: rows, error: null };
  let idColumn = 'booking_id';
  let { data, error } = await supabase.rpc('my_booking_contacts');
  if (error?.code === 'PGRST202') {
    // phase_an has not been run yet, so the columns are still readable.
    idColumn = 'id';
    ({ data, error } = await supabase.from('bookings')
      .select('id, customer_email, saved_address_id').eq('customer_id', userId));
  }
  if (error) return { data: rows, error };
  const contacts = new Map(((data ?? []) as BookingRecord[]).map((item) => [String(item[idColumn]), item]));
  return {
    data: rows.map((row) => {
      const contact = row.customer_id === userId ? contacts.get(String(row.id)) : undefined;
      return contact
        ? { ...row, customer_email: contact.customer_email, saved_address_id: contact.saved_address_id }
        : row;
    }),
    error: null,
  };
}

/** A remote row cannot carry the contact fields, so keep the ones this device has. */
function fromRemoteRow(row: BookingRecord, local: BookingData): BookingData {
  const remote = toLocalRow(row, 0);
  return {
    ...remote,
    messages: local.messages,
    preChecklist: remote.preChecklist?.length ? remote.preChecklist : local.preChecklist,
    postChecklist: remote.postChecklist?.length ? remote.postChecklist : local.postChecklist,
    customerEmail: local.customerEmail,
    savedAddressId: local.savedAddressId,
  };
}

const CLOSED_STATUSES = ['Completed', 'Cancelled', 'completed', 'cancelled'];

/** The number on the Bookings badge. It asks for ids and statuses only. */
export async function countActiveBookings(): Promise<number> {
  const isActive = (booking: { id?: string; status?: string }) =>
    !isLegacyDemoBooking(booking) && !CLOSED_STATUSES.includes(booking.status ?? '');
  const context = await authenticatedContext();
  if (!context) return readLocalBookings().filter(isActive).length;

  const { data, error } = await context.supabase
    .from('bookings')
    .select('id, status')
    .eq('customer_id', context.userId);
  if (error) {
    return readLocalBookings()
      .filter((booking) => booking.customerId === context.userId && isActive(booking)).length;
  }
  return (data ?? []).filter(isActive).length;
}

// The booking ids travel in the request address, so they are sent in groups.
// The database returns a limited number of rows at a time, so each group is
// read page by page.
const MESSAGE_BOOKING_GROUP = 100;
const MESSAGE_PAGE = 1000;

/**
 * Reads the messages of many bookings together. The database rules alone decide
 * which rows this account gets back.
 */
async function fetchBookingMessages(
  supabase: NonNullable<ReturnType<typeof getSupabaseClient>>,
  bookingIds: string[]
): Promise<{ data: Map<string, BookingRecord[]>; error: { message: string } | null }> {
  const byBooking = new Map<string, BookingRecord[]>();
  for (let start = 0; start < bookingIds.length; start += MESSAGE_BOOKING_GROUP) {
    const group = bookingIds.slice(start, start + MESSAGE_BOOKING_GROUP);
    let received = 0;
    for (;;) {
      const { data, error, count } = await supabase
        .from('messages')
        .select('booking_id, body, content, sender_role, attachments, created_at, id, has_masked_contact', { count: 'exact' })
        .in('booking_id', group)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(received, received + MESSAGE_PAGE - 1);
      if (error) return { data: byBooking, error };
      const rows = (data ?? []) as BookingRecord[];
      for (const row of rows) {
        const bookingId = String(row.booking_id);
        const existing = byBooking.get(bookingId);
        if (existing) existing.push(row);
        else byBooking.set(bookingId, [row]);
      }
      received += rows.length;
      // The server's page can be smaller than ours, so stop on the total.
      if (rows.length === 0 || received >= (count ?? 0)) break;
    }
  }
  return { data: byBooking, error: null };
}

function toChatMessage(row: BookingRecord): ChatMessage {
  const safeText = maskContactDetails(String(row.body ?? row.content ?? ''));
  return {
    id: String(row.id),
    sender: row.sender_role === 'pro' ? 'pro' : 'customer',
    text: safeText.value,
    attachments: normalizeAttachments(row.attachments),
    createdAt: String(row.created_at ?? ''),
    hasMaskedContact: Boolean(row.has_masked_contact) || safeText.wasFiltered,
  };
}

export async function loadBookings(): Promise<DataServiceResult<BookingData[]>> {
  const context = await authenticatedContext();
  if (!context) {
    return { ok: true, data: readLocalBookings(), mode: 'local' };
  }
  const active = bookingLoads.get(context.userId);
  if (active) return active;
  const pending = loadAuthenticatedBookings(context);
  bookingLoads.set(context.userId, pending);
  try {
    return await pending;
  } finally {
    if (bookingLoads.get(context.userId) === pending) bookingLoads.delete(context.userId);
  }
}

async function loadAuthenticatedBookings(
  context: NonNullable<Awaited<ReturnType<typeof authenticatedContext>>>
): Promise<DataServiceResult<BookingData[]>> {
  const since = checklistSequence();
  // Retries what is still waiting. The list does not have to wait for it,
  // because waiting ticks are shown on top of it either way.
  void flushPendingChecklists(context.supabase, context.userId).catch(() => null);
  const { data: customerRows, error: customerError } = await context.supabase
    .from('bookings')
    .select(BOOKING_COLUMNS)
    .eq('customer_id', context.userId)
    .order('created_at', { ascending: false });

  if (customerError) {
    return { ok: false, data: readLocalBookings(), error: customerError.message, mode: 'local' };
  }
  const { data: customerBookings, error: contactsError } = await withOwnContacts(
    context.supabase, context.userId, (customerRows ?? []) as unknown as BookingRecord[]);
  if (contactsError) {
    return { ok: false, data: readLocalBookings(), error: contactsError.message, mode: 'local' };
  }

  const { data: ownPros, error: prosError } = await context.supabase
    .from('pros')
    .select('id')
    .eq('user_id', context.userId);
  if (prosError) {
    return { ok: false, data: readLocalBookings(), error: prosError.message, mode: 'local' };
  }

  const proIds = (ownPros ?? []).map((pro) => String(pro.id));
  let proBookings: BookingRecord[] = [];
  if (proIds.length > 0) {
    const { data, error } = await context.supabase
      .from('bookings')
      .select(PRO_BOOKING_COLUMNS)
      .in('provider_id', proIds)
      .order('created_at', { ascending: false });
    if (error) {
      return { ok: false, data: readLocalBookings(), error: error.message, mode: 'local' };
    }
    proBookings = ((data ?? []) as unknown as BookingRecord[])
      .map((row) => forPro(row, context.userId));
  }

  const rowsById = new Map<string, BookingRecord>();
  // A Pro who booked themselves keeps the full customer row, which comes first.
  for (const row of [...customerBookings, ...proBookings]) {
    if (!rowsById.has(String(row.id))) rowsById.set(String(row.id), row);
  }
  const data = [...rowsById.values()].map((row, index) => toLocalRow(row, index));
  const messages = await fetchBookingMessages(
    context.supabase, data.map((booking) => booking.id ?? '').filter(Boolean));
  clearResolvedConflicts(context.userId, data);
  // Confirmed bookings must stay visible even when messages cannot be loaded
  // (RLS/column mismatch), so they are returned without messages.
  if (messages.error) {
    return { ok: true, data: withPendingChecklists(context.userId, data, since), mode: 'supabase' };
  }
  for (const booking of data) {
    booking.messages = (messages.data.get(booking.id ?? '') ?? []).map(toChatMessage);
  }
  // Hydrate proofs from private storage via signed URLs for every booking that
  // has a UUID id (photos may be uploaded before the booking is Completed).
  // Per-phase merge so partial/missing proofs never wipe existing fallbacks.
  const proofErrors: string[] = [];
const hasUuidId = (booking: { id?: string | null }): boolean =>
        Boolean(booking.id) && /^[0-9a-f-]{36}$/i.test(booking.id as string);
  await Promise.all(
    data
      .filter(hasUuidId)
      .map(async (booking) => {
        const bookingId = booking.id as string;
        const result = await fetchBookingProofSignedUrls(bookingId);
        for (const phase of [result.before, result.after]) {
          if (phase.error) {
            // Concise error log only for failed sign calls.
            if (typeof console !== 'undefined') {
              console.warn('[proof] sign failed', phase.kind, phase.error);
            }
            proofErrors.push(`${booking.code}:${phase.kind}: ${phase.error}`);
          }
        }
        // Proofs saved on the booking row itself come from before storage was used.
        booking.serviceProof = { ...booking.serviceProof, ...result.proof };
        // The database answered in full, so a photo it no longer has is gone.
        booking.proofsFromServer = result.complete;
      }),
  );
  if (proofErrors.length > 0 && typeof console !== 'undefined') {
    console.warn('[proof] some booking proofs could not be signed:', proofErrors.length);
  }
  // Persist hydrated (signed-URL) proofs to the local cache so stale inline
  // dataUrls from before the storage migration are not shown on reload.
  try {
    if (typeof window !== 'undefined') {
      const hydrated = data.filter((b) => b.id && /^[0-9a-f-]{36}$/i.test(b.id));
      if (hydrated.length > 0) {
        const local = readLocalBookings();
        const merged = local.map((b) => {
          const remote = hydrated.find((r) => r.code === b.code);
          return remote?.proofsFromServer ? { ...b, serviceProof: remote.serviceProof } : b;
        });
        if (merged.some((b, idx) => b !== local[idx])) writeLocalBookings(merged, false);
      }
    }
  } catch {
    // Ignore cache cleanup failures.
  }
  return { ok: true, data: withPendingChecklists(context.userId, data, since), mode: 'supabase' };
}

const PROOF_BUCKET = 'booking-proofs';

/** Proof photos live in private storage, so their text is never sent to a booking row. */
export function withoutPhotoText(proof: ServiceProof | undefined): ServiceProof {
  return Object.fromEntries(Object.entries(proof ?? {})
    .filter(([, photo]) => photo && !photo.dataUrl?.startsWith('data:')));
}

function uuid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export type ProofUploadResult =
  | { ok: true; storagePath: string }
  | { ok: false; error: string };

/**
 * Upload a proof image to the private `booking-proofs` bucket under
 * `bookings/{bookingId}/{kind}-{uuid}.jpg` and record it in `booking_proofs`.
 * Only allowed while the booking is still `confirmed` (unlocked).
 */
export async function uploadBookingProof(
  bookingId: string,
  kind: 'before' | 'after',
  file: File,
  uploadedBy: string,
  caption = '',
): Promise<ProofUploadResult> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, error: 'Storage is unavailable.' };
  if (file.size > 5 * 1024 * 1024) return { ok: false, error: 'Image must be 5 MB or smaller.' };
  if (!file.type.startsWith('image/')) return { ok: false, error: 'Choose an image file.' };

  const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const objectKey = `bookings/${bookingId}/${kind}-${uuid()}.${extension}`;

  const { data: uploadData, error: uploadError } = await supabase.storage
    .from(PROOF_BUCKET)
    .upload(objectKey, file, { contentType: file.type, upsert: false });
  if (uploadError) return { ok: false, error: uploadError.message };

  // The canonical object key is whatever .upload() reports (may be normalized).
  const storedKey = uploadData?.path ?? objectKey;

  const { error: insertError } = await supabase
    .from('booking_proofs')
    .insert({
      booking_id: bookingId,
      kind,
      storage_path: storedKey,
      uploaded_by: uploadedBy,
      caption: storedCaption(caption),
    });
  if (insertError) {
    await supabase.storage.from(PROOF_BUCKET).remove([storedKey]);
    return { ok: false, error: insertError.message };
  }
  return { ok: true, storagePath: storedKey };
}

export const PROOF_OWNER_MESSAGE =
  'Only the person who uploaded this photo can change it, and only until the job is completed.';

function storedCaption(caption: string): string {
  return maskContactDetails(caption).value.slice(0, 300);
}

type ProofChange = { ok: true } | { ok: false; error: string };

/** The database decides who may change a proof. No changed row means it refused. */
export async function saveProofCaption(
  bookingId: string,
  storagePath: string,
  caption: string,
): Promise<ProofChange> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, error: 'Storage is unavailable.' };
  const { data, error } = await supabase
    .from('booking_proofs')
    .update({ caption: storedCaption(caption) })
    .eq('booking_id', bookingId)
    .eq('storage_path', storagePath)
    .select('id');
  if (error) return { ok: false, error: error.message };
  return data?.length ? { ok: true } : { ok: false, error: PROOF_OWNER_MESSAGE };
}

/** Removes every photo this account uploaded for one side, so an older one does not come back. */
export async function removeBookingProof(
  bookingId: string,
  kind: 'before' | 'after',
): Promise<ProofChange> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, error: 'Storage is unavailable.' };
  const { data, error } = await supabase
    .from('booking_proofs')
    .delete()
    .eq('booking_id', bookingId)
    .eq('kind', kind)
    .select('storage_path');
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: PROOF_OWNER_MESSAGE };
  // The photo is already gone from the booking. A file left behind stays private.
  await supabase.storage.from(PROOF_BUCKET)
    .remove(data.map((row) => normalizeStoragePath(String(row.storage_path))));
  return { ok: true };
}

export type StoredProofRow = {
  id: string;
  kind: 'before' | 'after';
  storage_path: string;
  uploaded_at: string;
  uploaded_by?: string;
  caption?: string;
};

/**
 * Normalize a stored storage_path so it can be passed to createSignedUrl.
 * Strips a leading slash and any accidental bucket-name prefix or duplicate
 * `booking-proofs/` segment, e.g. `booking-proofs/bookings/...` or `/bookings/...`.
 */
export function normalizeStoragePath(storagePath: string): string {
  let path = String(storagePath ?? "").trim();
  if (path.startsWith("/")) path = path.replace(/^\/+/, "");
  // Drop a leading bucket name if present.
  const bucketPrefix = `${PROOF_BUCKET}/`;
  if (path.toLowerCase().startsWith(bucketPrefix)) path = path.slice(bucketPrefix.length);
  // Collapse accidental duplicated bucket segments.
  while (path.toLowerCase().startsWith(bucketPrefix)) path = path.slice(bucketPrefix.length);
  // Remove any leading `bookings/` duplication beyond the single expected segment.
  return path;
}

/** Stored proof rows for a booking, newest first (latest per kind wins). Null if they could not be read. */
export async function loadBookingProofRows(bookingId: string): Promise<StoredProofRow[] | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('booking_proofs')
    .select('id, kind, storage_path, uploaded_at, uploaded_by, caption')
    .eq('booking_id', bookingId)
    .order('uploaded_at', { ascending: false });
  if (error) {
    if (typeof console !== 'undefined') {
      console.warn('[proof] load booking_proofs failed', error.message);
    }
    return null;
  }
  return (data ?? []) as StoredProofRow[];
}

function toProofPhoto(signedUrl: string, path: string, row: StoredProofRow): ProofPhoto {
  return {
    dataUrl: signedUrl,
    path,
    uploadedBy: row.uploaded_by,
    caption: row.caption ?? '',
    updatedAt: row.uploaded_at,
  };
}

export type ProofUrlResult = {
  proof: ServiceProof;
  errors: string[];
};

export type SignedProof = {
  url: string | null;
  error: string | null;
  storagePath: string;
  kind: 'before' | 'after';
  rowId: string;
};

/**
 * Query public.booking_proofs for booking.id (newest first), pick the latest
 * before and latest after row, and sign each with a 1h URL. Returns explicit
 * { url, error } per phase plus the storage_path used; never swallows errors.
 */
export async function fetchBookingProofSignedUrls(
  bookingId: string,
): Promise<{
  before: SignedProof;
  after: SignedProof;
  proof: ServiceProof;
  errors: string[];
  /** False when a proof could not be read or signed, so the screen keeps what it has. */
  complete: boolean;
}> {
  const empty = (kind: 'before' | 'after'): SignedProof => ({
    url: null,
    error: null,
    storagePath: '',
    kind,
    rowId: '',
  });
  const before = empty('before');
  const after = empty('after');
  const proof: ServiceProof = {};
  const errors: string[] = [];

  const rows = await loadBookingProofRows(bookingId);
  const supabase = getSupabaseClient();
  if (!supabase) {
    const err = 'Supabase client unavailable';
    before.error = err; after.error = err;
    errors.push(err);
    return { before, after, proof, errors, complete: false };
  }
  if (!rows?.length) {
    // No proof rows is a valid empty state, not an error.
    return { before, after, proof, errors, complete: rows !== null };
  }

  const targets: Array<{ kind: 'before' | 'after'; row: StoredProofRow }> = [];
  const beforeRow = rows.find((r) => r.kind === 'before');
  const afterRow = rows.find((r) => r.kind === 'after');
  if (beforeRow) targets.push({ kind: 'before', row: beforeRow });
  if (afterRow) targets.push({ kind: 'after', row: afterRow });

  await Promise.all(
    targets.map(async ({ kind, row }) => {
      const path = normalizeStoragePath(row.storage_path);
      const target = kind === 'before' ? before : after;
      target.storagePath = path;
      target.rowId = row.id;
      const { data, error } = await supabase.storage
        .from(PROOF_BUCKET)
        .createSignedUrl(path, 3600);
      if (error || !data?.signedUrl) {
        const msg = `${kind} (${row.id}): ${error?.message ?? 'no signed url'} path=${path}`;
        target.error = msg;
        errors.push(msg);
        if (typeof console !== 'undefined') {
          console.warn('[proof] createSignedUrl failed', msg);
        }
        return;
      }
      target.url = data.signedUrl;
      proof[kind] = toProofPhoto(data.signedUrl, path, row);
    }),
  );

  return { before, after, proof, errors, complete: errors.length === 0 };
}

/**
 * Build a ServiceProof with signed URLs, taking the LATEST `before` and the
 * LATEST `after` row (rows are returned newest-first). Binds URLs to the
 * before/after images and logs any signing failure instead of swallowing it.
 */
export async function loadBookingProofUrls(
  bookingId: string,
): Promise<ProofUrlResult> {
  const rows = (await loadBookingProofRows(bookingId)) ?? [];
  const supabase = getSupabaseClient();
  if (!supabase) return { proof: {}, errors: ['Supabase client unavailable.'] };
  if (rows.length === 0) return { proof: {}, errors: [] };

  const latestBefore = rows.find((row) => row.kind === 'before');
  const latestAfter = rows.find((row) => row.kind === 'after');
  const targets = [latestBefore, latestAfter].filter(Boolean) as StoredProofRow[];

  const urls: ServiceProof = {};
  const errors: string[] = [];
  await Promise.all(
    targets.map(async (row) => {
      const path = normalizeStoragePath(row.storage_path);
      const { data, error } = await supabase.storage
        .from(PROOF_BUCKET)
        .createSignedUrl(path, 3600);
      if (error || !data?.signedUrl) {
        const message = `${row.kind} (${row.id}): ${error?.message ?? 'no signed url'} path=${path}`;
        errors.push(message);
        if (typeof console !== 'undefined') console.warn('[proof] sign failed', row.kind, error?.message ?? 'no signed url');
        return;
      }
      urls[row.kind] = toProofPhoto(data.signedUrl, path, row);
    }),
  );
  return { proof: urls, errors };
}

export async function saveBooking(
  booking: BookingData,
  dispatchChange = true
): Promise<DataServiceResult<BookingData>> {
  const saveLocally = () => {
    const current = readLocalBookings();
    writeLocalBookings(
      [booking, ...current.filter((item) => item.code !== booking.code)],
      dispatchChange
    );
  };
  if (typeof booking.totalAmount !== 'number' || !Number.isFinite(booking.totalAmount) || booking.totalAmount < 0) {
    return { ok: false, error: 'Booking total must be a valid non-negative number.', mode: 'local' };
  }
  if (!booking.providerId || booking.providerId.startsWith('sample-')) {
    saveLocally();
    return { ok: true, mode: 'local' };
  }
  const context = await authenticatedContext();
  if (!context) {
    saveLocally();
    return { ok: true, mode: 'local' };
  }
  const serviceDate = booking.date || booking.acceptedDate || booking.alternateDate;
  if (!serviceDate) {
    saveLocally();
    return {
      ok: false,
      error: 'A service date is required before this booking can sync.',
      mode: 'local',
    };
  }
  const { supabase, userId } = context;
  const conflictKey = `${userId}:${booking.code}`;
  const setConflictSuppressed = (suppressed: boolean) => {
    const conflicts = readLocalRecords<string>(BOOKING_CONFLICTS_KEY)
      .filter((key) => key !== conflictKey);
    if (suppressed) conflicts.push(conflictKey);
    writeLocalRecords(BOOKING_CONFLICTS_KEY, conflicts);
  };
  const reconcileBooking = (row: Record<string, unknown>) => {
    const remote = fromRemoteRow(row, booking);
    setConflictSuppressed(false);
    writeLocalBookings(
      [remote, ...readLocalBookings().filter((item) => item.code !== booking.code)],
      false
    );
    if (dispatchChange && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('life-market:bookings-change', {
        detail: { reconciledBookings: [remote] },
      }));
    }
    return { ok: true, conflict: false, error: undefined, data: remote, mode: 'supabase' as const };
  };
  type DbError = { code?: string; message?: string } | null | undefined;
  const removeConflictingBooking = (dbError?: DbError) => {
    writeLocalBookings(readLocalBookings().filter((item) => item.code !== booking.code), false);
    if (dispatchChange && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('life-market:bookings-change', {
        detail: { removedBookingCodes: [booking.code] },
      }));
    }
    const detail = dbError ? ` (db_code=${dbError.code ?? 'unknown'}, db_message=${dbError.message ?? ''})` : '';
    console.error(`Booking slot conflict for ${booking.code}:${detail}`);
    return { ok: false, conflict: true, error: `${SLOT_CONFLICT_MESSAGE}${detail}`, mode: 'supabase' as const };
  };

  /**
   * A 23505 on bookings_pro_slot_unique can mean two very different things:
   *  - the local booking already exists remotely under the same code (safe to
   *    reconcile by fetching the authoritative row), or
   *  - the slot is genuinely taken by someone else (no local push should happen).
   * When the error is the slot unique violation we fetch the conflicting row and
   * reconcile/skip the duplicate push instead of failing account sync with a
   * slot-conflict banner.
   */
  const isSlotUniqueViolation = (dbError: DbError): boolean =>
    Boolean(dbError && (dbError.code === '23505' || isSlotConflict(dbError)));

  /**
   * Reconcile a local booking against the authoritative remote row for the same
   * code. Returns null when the remote row does not exist or is not usable (i.e.
   * a genuine slot conflict that must surface to the user).
   */
  const usableRemoteRow = (row: Record<string, unknown> | null, code: string, userId: string): Record<string, unknown> | null => {
    if (!row || row.code !== code) return null;
    if (row.customer_id != null && row.customer_id !== userId) {
      // The remote row belongs to another account: this booking is not
      // available to this account. Never keep (or create) a sync-conflict
      // marker for it so it cannot re-trigger life-market-booking-sync-conflicts.
      removeBookingConflict(userId, code);
      return null;
    }
    const isResolved = isResolvedBookingConflict({
      status: row.status,
      paymentStatus: row.payment_status,
    });
    const isOwnPending = isOwnPendingPaymentBooking(
      {
        status: row.status,
        paymentStatus: row.payment_status,
        pendingPayment: row.status === 'pending_payment',
        customerId: row.customer_id,
        holdExpiresAt: row.hold_expires_at,
      },
      userId,
    );
    if (!isResolved && !isOwnPending) return null;
    return row;
  };

  // A Pro saving a customer's booking reads only the Pro view of it.
  const savingAsPro = Boolean(booking.customerId && booking.customerId !== userId);
  async function findBookingByCode() {
    const { data, error } = await supabase.from('bookings').select(BOOKING_COLUMNS)
      .eq('code', booking.code).maybeSingle();
    const row = data as unknown as BookingRecord | null;
    return { data: row && savingAsPro ? forPro(row, userId) : row, error };
  }

  /**
   * Resolve a slot conflict by reconciling with the remote row when one exists
   * for this code, otherwise report a genuine conflict. When the caller has an
   * insert/update failure on a slot unique violation, the local push is skipped
   * (or reconciled) instead of failing account sync with a slot-conflict banner.
   */
  async function resolveConflict(acceptPending = false, dbError?: DbError): Promise<DataServiceResult<BookingData>> {
    setConflictSuppressed(true);
    // Single authoritative lookup shared by the slot-unique and generic checks.
    const { data, error } = await findBookingByCode();
    if (isSlotUniqueViolation(dbError) && !error) {
      const remoteRow = usableRemoteRow(data as Record<string, unknown> | null, booking.code, userId);
      if (remoteRow) {
        if (booking.status === 'Pending Pro Confirmation' || isResolvedBookingConflict(remoteRow)) {
          return reconcileBooking(remoteRow);
        }
        if (acceptPending && isOwnPendingPaymentBooking(remoteRow, userId)) {
          return reconcileBooking(remoteRow);
        }
        // A conflicting row for this code exists but cannot be reconciled
        // (e.g. someone else's hold): do not delete it, just surface the
        // unresolved conflict rather than silently dropping the booking.
        setConflictSuppressed(false);
        return {
          ok: false,
          conflict: true,
          error: `${SLOT_CONFLICT_MESSAGE} (existing booking ${booking.code} is not editable from this account)`,
          mode: 'supabase' as const,
        };
      }
    }

    if (error) {
      return { ok: false, error: `Could not verify booking ${booking.code}: ${error.message}`, mode: 'supabase' as const };
    }
    if (data && data.code === booking.code && isOwnPendingPaymentBooking(data, userId)) {
      if (booking.status === 'Pending Pro Confirmation') return reconcileBooking(data);
      setConflictSuppressed(false);
      return { ok: false, error: 'This booking cannot be changed while payment is pending.', mode: 'supabase' as const };
    }
    if (data && data.code === booking.code && (isResolvedBookingConflict(data) ||
        (acceptPending && data.status === 'pending' && data.code === booking.code &&
          data.customer_id === userId &&
          booking.status === 'Pending Pro Confirmation'))) {
      return reconcileBooking(data);
    }
    return removeConflictingBooking(dbError);
  }

  const statusMap: Record<BookingData['status'], string> = {
    'Pending Pro Confirmation': 'pending',
    Confirmed: 'confirmed',
    'Pending confirmation': 'pending_confirmation',
    Completed: 'completed',
    Cancelled: 'cancelled',
  };
  const mutableFields = {
    ...(booking.customerName !== undefined ? { customer_name: booking.customerName.trim() || null } : {}),
    ...(booking.customerEmail !== undefined ? { customer_email: booking.customerEmail.trim() || null } : {}),
    ...(booking.customerAddress !== undefined ? { customer_address: booking.customerAddress } : {}),
    ...(booking.customerCity !== undefined ? { customer_city: booking.customerCity } : {}),
    ...(booking.customerZip !== undefined ? { customer_zip: booking.customerZip } : {}),
    ...(booking.savedAddressId !== undefined ? { saved_address_id: booking.savedAddressId } : {}),
    customer_rating: booking.customerRating ?? null,
    customer_review: booking.customerReview ?? null,
    service_date: serviceDate,
    preferred_date: booking.date || null,
    preferred_time_slot: booking.timeSlot,
    alternate_date: booking.alternateDate || null,
    alternate_time_slot: booking.alternateTimeSlot || null,
    accepted_date: booking.acceptedDate || null,
    accepted_time_slot: booking.acceptedTimeSlot || null,
    status: statusMap[booking.status],
    cslb_notice_acknowledged: Boolean(booking.cslbNoticeAcknowledged),
    pro_completed_at: booking.proCompletedAt ?? null,
    customer_completed_at: booking.customerCompletedAt ?? null,
    payment_receipt_sent_at: booking.paymentReceiptSentAt ?? null,
  };
  const insertFields = {
    code: booking.code,
    customer_id: booking.customerId ?? userId,
    provider_name: booking.providerName,
    provider_id: booking.providerId,
    category: booking.category,
    selected_package: { hours: booking.hours },
    add_ons: booking.addOns,
    total_amount: booking.totalAmount,
    base_amount: booking.baseAmount ?? 0,
    addons_amount: booking.addOnsAmount ?? 0,
    platform_fee: booking.platformFee ?? 0,
    customer_platform_fee: booking.customerPlatformFee ?? 0,
    protection_fee: booking.protectionFee ?? 0,
    pro_payout: booking.proPayout ?? 0,
    applied_commission_rate: booking.commissionRate ?? null,
    commission_amount: booking.commissionAmount ?? null,
    pro_payout_amount: booking.proPayoutAmount ?? null,
    payment_mode: booking.paymentMode ?? null,
    payment_status: booking.paymentStatus ?? 'pending',
    cslb_license_number: booking.cslbLicenseNumber ?? null,
    requires_cslb: booking.totalAmount >= 1000,
    legal_accepted_at: booking.legalAcceptedAt ?? null,
    legal_version: booking.legalVersion ?? null,
    // Only a new booking writes the whole checklist. Later ticks are sent one
    // by one (checklist-sync.ts), so an old device copy cannot replace them.
    checklist_state: {
      preChecklist: booking.preChecklist,
      postChecklist: booking.postChecklist,
      serviceProof: withoutPhotoText(booking.serviceProof),
    },
    ...mutableFields,
  };

  async function updateExistingBooking(existingStatus: string) {
    const { data, error, status } = await supabase
      .from('bookings')
      .update({
        ...mutableFields,
        status: existingStatus === 'pending_payment' && booking.status === 'Pending Pro Confirmation'
          ? 'pending_payment' : mutableFields.status,
      })
      .eq('code', booking.code)
      .select('id')
      .maybeSingle();
    return {
      ok: !error && Boolean(data),
      conflict: Boolean(error && (isSlotConflict(error) || status === 409)),
      code: error?.code,
      error: error?.message ?? (!data ? BOOKING_NOT_AVAILABLE_MESSAGE : undefined),
    };
  }

  async function saveRemoteBooking(): Promise<DataServiceResult<BookingData>> {
    const { data: existing, error: lookupError } = await findBookingByCode();
    if (lookupError) {
      saveLocally();
      return { ok: false, error: lookupError.message, mode: 'local' };
    }

    if (existing) {
      if (existing.code === booking.code && isOwnPendingPaymentBooking(existing, userId) &&
          booking.status === 'Pending Pro Confirmation') {
        return reconcileBooking(existing);
      }
      if (isResolvedBookingConflict(existing)) {
        // The Stripe webhook or a prior sync already finalized this booking
        // (same code). Treat it as already synced instead of updating it into
        // a slot conflict against itself.
        return reconcileBooking(existing);
      }
      const remoteCustomerId = existing.customer_id == null ? null : String(existing.customer_id);
      const isForeignRow = remoteCustomerId !== null && remoteCustomerId !== userId;
      // Foreign rows are still attempted: RLS/slot checks decide. A rejected
      // attempt is routed through resolveConflict (which removes the booking
      // for another account); an accepted one is removed below.
      const result = await updateExistingBooking(String(existing.status));
      if (!result.ok) {
        if (result.conflict) return resolveConflict(false, { code: result.code, message: result.error });
        if (isBookingNotAvailableError(result.error)) {
          // The booking is not available to this account: remove it from the
          // local cache and clear any conflict marker so it can never re-render
          // the sync banner. Do not re-save it or surface an error.
          writeLocalBookings(
            readLocalBookings().filter((item) => item.code !== booking.code),
            false,
          );
          if (dispatchChange && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('life-market:bookings-change', {
              detail: { removedBookingCodes: [booking.code] },
            }));
          }
          removeBookingConflict(userId, booking.code);
          return { ok: true, mode: 'supabase' };
        }
        saveLocally();
        return { ok: false, error: result.error, mode: 'local' };
      }
      if (isForeignRow) {
        // The remote row belongs to another account: this booking is not
        // available to this account. Remove it from the local cache and clear
        // any conflict marker so it can never re-trigger
        // life-market-booking-sync-conflicts or re-render the sync banner.
        writeLocalBookings(
          readLocalBookings().filter((item) => item.code !== booking.code),
          false,
        );
        if (dispatchChange && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('life-market:bookings-change', {
            detail: { removedBookingCodes: [booking.code] },
          }));
        }
        removeBookingConflict(userId, booking.code);
        return { ok: true, mode: 'supabase' };
      }
    } else {
      if (readLocalRecords<string>(BOOKING_CONFLICTS_KEY).includes(conflictKey)) {
        return removeConflictingBooking();
      }
      const slotDate = booking.acceptedDate || booking.date;
      const slot = booking.acceptedTimeSlot || booking.timeSlot;
      const activeSlot = Boolean(slotDate && slot &&
        (booking.status === 'Pending Pro Confirmation' || booking.status === 'Confirmed'));
      const slotKey = activeSlot ? JSON.stringify([booking.providerId, slotDate, slot]) : '';
      while (slotKey && bookingSlots.has(slotKey)) await bookingSlots.get(slotKey);
      let releaseSlot: (() => void) | undefined;
      const pendingSlot = slotKey ? new Promise<void>((resolve) => { releaseSlot = resolve; }) : undefined;
      if (slotKey && pendingSlot) bookingSlots.set(slotKey, pendingSlot);
      try {
        if (activeSlot) {
          const { data: booked, error: availabilityError } = await supabase.rpc('get_pro_booked_slots', {
            p_pro_id: booking.providerId,
            p_from: slotDate,
            p_to: slotDate,
          });
          if (availabilityError) {
            saveLocally();
            return { ok: false, error: `Could not check booking availability: ${availabilityError.message}`, mode: 'local' };
          }
          if ((booked ?? []).some((item: { booked_date: string; time_slot: string }) =>
            item.booked_date === slotDate && item.time_slot === slot)) {
            return resolveConflict(true);
          }
        }
        const { error, status } = await supabase.from('bookings').insert(insertFields);
        if (error) {
          if (error.code === '42501') {
            // Only the server creates bookings. One that exists only in this browser stays local.
            saveLocally();
            return { ok: true, mode: 'local' };
          }
          if (error.code === 'LM001') return { ok: false, error: error.message, mode: 'supabase' };
          if (isSlotConflict(error) || status === 409) {
            return resolveConflict(true, { code: error.code, message: error.message });
          }
          saveLocally();
          return { ok: false, error: error.message, mode: 'local' };
        }
      } finally {
        if (slotKey && bookingSlots.get(slotKey) === pendingSlot) bookingSlots.delete(slotKey);
        releaseSlot?.();
      }
    }

    setConflictSuppressed(false);
    // A list requested before this write would bring the old values back.
    bookingLoads.delete(userId);
    saveLocally();
    return { ok: true, mode: 'supabase' };
  }

  while (bookingSaves.has(conflictKey)) {
    const previous = await bookingSaves.get(conflictKey);
    if (previous && !previous.ok) return previous;
  }
  const pending = saveRemoteBooking();
  bookingSaves.set(conflictKey, pending);
  try {
    return await pending;
  } finally {
    if (bookingSaves.get(conflictKey) === pending) bookingSaves.delete(conflictKey);
  }
}

async function storeChatPhotos(
  supabase: NonNullable<ReturnType<typeof getSupabaseClient>>,
  bookingId: string,
  folder: string,
  attachments: ImageAttachment[],
): Promise<
  | { ok: true; attachments: Array<Omit<ImageAttachment, 'dataUrl'>> }
  | { ok: false; error: string }
> {
  const stored: Array<Omit<ImageAttachment, 'dataUrl'>> = [];
  for (const [index, { id, fileName, mimeType, dataUrl, path }] of attachments.entries()) {
    if (path) {
      stored.push({ id, fileName, mimeType, path });
      continue;
    }
    const photo = readPhotoForUpload(dataUrl);
    if (!photo.ok) return photo;
    const newPath = chatPhotoPath(bookingId, folder, index, photo.extension);
    const error = await uploadPrivatePhoto(supabase, CHAT_PHOTO_BUCKET, newPath, photo.bytes, photo.mimeType);
    if (error) return { ok: false, error };
    stored.push({ id, fileName, mimeType: photo.mimeType, path: newPath });
  }
  return { ok: true, attachments: stored };
}

export async function sendMessage(
  bookingCode: string,
  role: 'customer' | 'pro',
  content: string,
  hasMaskedContact: boolean,
  attachments: ImageAttachment[] = [],
  messageId?: string
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context) return { ok: true, mode: 'local' };

  const { data: booking, error: bookingError } = await context.supabase
    .from('bookings')
    .select('id')
    .eq('code', bookingCode)
    .maybeSingle();
  if (bookingError) {
    return { ok: false, error: bookingError.message, mode: 'local' };
  }
  if (!booking) return { ok: false, error: 'Booking not found.', mode: 'local' };

  const safeText = maskContactDetails(content);
  const savedId = messageId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(messageId)
    ? messageId
    : undefined;
  // Photos go to private storage first. The row keeps only their paths.
  const stored = await storeChatPhotos(context.supabase, String(booking.id), savedId ?? uuid(), attachments);
  if (!stored.ok) return { ok: false, error: stored.error, mode: 'local' };
  const row: Record<string, unknown> = {
    booking_id: booking.id,
    sender_id: context.userId,
    sender_role: role,
    body: safeText.value,
    content: safeText.value,
    has_masked_contact: hasMaskedContact || safeText.wasFiltered,
    attachments: stored.attachments,
  };
  if (savedId) row.id = savedId;

  const { error } = await context.supabase.from('messages').insert(row);
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export function subscribeToBookingMessages(
  onMessage: (message: RemoteBookingMessage) => void,
  onError: (message: string) => void
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};
  const client = supabase;

  let channel: RealtimeChannel | null = null;
  let generation = 0;
  let disposed = false;
  let reconnectAttempts = 0;
  let reconnectTimer: number | null = null;

  const isDev = typeof process !== "undefined" && process.env.NODE_ENV !== "production";
  const log = (...args: unknown[]) => {
    if (isDev) console.info("[live-messages]", ...args);
  };

  function removeChannel() {
    const previousChannel = channel;
    channel = null;
    if (previousChannel) void client.removeChannel(previousChannel);
  }

  function logAuthState(reason: string): void {
    if (!isDev) return;
    void client.auth.getSession().then(({ data }) => {
      const user = data.session?.user;
      log("close", reason, {
        hasSession: Boolean(data.session),
        hasUser: Boolean(user),
        authState: user ? "signed-in" : "signed-out",
      });
    });
  }

  function clearReconnectTimer() {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function reportPersistentError(): void {
    clearReconnectTimer();
    onError("Live messaging is still unavailable. Messages remain saved on this device.");
  }

  function connect(session: Session | null, attempt = 0): void {
    const currentGeneration = ++generation;
    removeChannel();
    if (!session || disposed) return;

    channel = client
      .channel(`life-market-messages-${session.user.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          const bookingId = String(row.booking_id ?? '');
          if (!bookingId) return;

          void client
            .from('bookings')
            .select('code')
            .eq('id', bookingId)
            .maybeSingle()
            .then(({ data, error }) => {
              if (disposed || currentGeneration !== generation) return;
              if (error) {
                onError(`Could not load a new message's booking: ${error.message}`);
                return;
              }
              if (!data) return;

              const safeText = maskContactDetails(
                String(row.body ?? row.content ?? '')
              );
              onMessage({
                id: String(row.id),
                bookingCode: String(data.code),
                sender: row.sender_role === 'pro' ? 'pro' : 'customer',
                text: safeText.value,
                attachments: normalizeAttachments(row.attachments),
                createdAt: String(row.created_at ?? new Date().toISOString()),
                hasMaskedContact:
                  Boolean(row.has_masked_contact) || safeText.wasFiltered,
              });
            });
        }
      )
      .subscribe((status, error) => {
        if (disposed || currentGeneration !== generation) return;

        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          log("channel-error", {
            status,
            code: (error as { code?: string } | null)?.code,
            message: error?.message,
            attempt: reconnectAttempts,
          });
          // Only surface as a banner after we exhaust backoff; transient drops recover internally.
          scheduleReconnect(session, attempt + 1, error);
          return;
        }

        if (status === 'CLOSED') {
          log("channel-closed", { attempt: reconnectAttempts });
          scheduleReconnect(session, attempt + 1);
          return;
        }

        // CHANNEL_SYNCED / subscribed: healthy, reset backoff.
        reconnectAttempts = 0;
        log("subscribed", { attempt: reconnectAttempts });
      });
  }

  function scheduleReconnect(
    session: Session | null,
    attempt: number,
    error?: { message?: string } | null
  ): void {
    if (disposed) return;
    if (reconnectTimer !== null) return;
    if (attempt > 8) {
      logAuthState("reconnect-exhausted");
      reportPersistentError();
      return;
    }

    const delay = Math.min(30000, 1000 * 2 ** (attempt - 1)) * (0.5 + Math.random() * 0.5);
    log("scheduling-reconnect", { attempt, delayMs: Math.round(delay), error: error?.message });
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      // Refresh the auth token before reconnecting so an expired token can't cause repeated 1006s.
      void client.auth.refreshSession().then(({ data, error: refreshError }) => {
        if (disposed) return;
        if (refreshError) {
          log("refresh-session-error", refreshError.message);
          // Fall back to the existing session; if there is none, we can't reconnect.
          if (data.session) connect(data.session, attempt);
          else scheduleReconnect(null, attempt + 1);
          return;
        }
        connect(data.session ?? session, attempt);
      });
    }, delay);
  }

  const { data: authData } = client.auth.onAuthStateChange((event, session) => {
    if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
      if (disposed) return;
      window.setTimeout(() => {
        if (disposed) return;
        if (event === 'SIGNED_OUT') {
          clearReconnectTimer();
          reconnectAttempts = 0;
          removeChannel();
          return;
        }
        // On sign-in / auth change, reset backoff and reconnect immediately.
        reconnectAttempts = 0;
        clearReconnectTimer();
        connect(session, 0);
      }, 0);
    }
  });
  void client.auth.getSession().then(({ data, error }) => {
    if (error) {
      onError(`Could not check your live message session: ${error.message}`);
      return;
    }
    if (!disposed) connect(data.session, 0);
  });

  return () => {
    disposed = true;
    generation += 1;
    clearReconnectTimer();
    authData.subscription.unsubscribe();
    removeChannel();
  };
}

export async function loadCustomerReviews(): Promise<DataServiceResult<CustomerReviewData[]>> {
  const context = await authenticatedContext();
  if (!context) {
    return { ok: true, data: readLocalRecords<CustomerReviewData>(REVIEWS_KEY), mode: 'local' };
  }

  const { data, error } = await context.supabase
    .from('reviews')
    .select('id, booking_code, provider_id, reviewer_name, rating, service, comment, created_at')
    .order('created_at', { ascending: false });
  if (error) {
    return {
      ok: false,
      data: readLocalRecords<CustomerReviewData>(REVIEWS_KEY),
      error: error.message,
      mode: 'local',
    };
  }
  const reviews = (data ?? []).map((row) => ({
    id: String(row.id),
    providerId: String(row.provider_id),
    bookingCode: String(row.booking_code),
    name: String(row.reviewer_name),
    rating: Number(row.rating),
    date: new Date(String(row.created_at)).toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
    }),
    service: String(row.service),
    text: String(row.comment),
  }));
  return { ok: true, data: reviews, mode: 'supabase' };
}

/**
 * Reviews anyone may read, also signed out: first name, rating, text and month.
 * Newest first, for one Pro or for all. Mode 'local' means there is no database.
 */
export async function loadPublicReviews(
  options: { providerId?: string; limit?: number } = {},
): Promise<DataServiceResult<PublicReview[]>> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: true, data: [], mode: 'local' };

  let query = supabase
    .from('reviews_public')
    .select('provider_id, first_name, rating, comment, review_date')
    .order('review_date', { ascending: false })
    .limit(options.limit ?? 50);
  if (options.providerId) query = query.eq('provider_id', options.providerId);
  const { data, error } = await query;
  if (error) {
    console.error('Could not load public reviews:', error.message);
    return { ok: false, data: [], error: error.message, mode: 'supabase' };
  }
  const reviews = (data ?? []).map((row) => ({
    providerId: String(row.provider_id),
    name: String(row.first_name),
    rating: Number(row.rating),
    // The date has no time, so read it as UTC to keep the month.
    date: new Date(String(row.review_date)).toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }),
    text: String(row.comment),
  }));
  return { ok: true, data: reviews, mode: 'supabase' };
}

// Keeps a review on this device only (preview mode). Signed-in reviews are
// written by the server, in /api/bookings/review.
export async function saveCustomerReview(
  review: CustomerReviewData
): Promise<DataServiceResult> {
  const localReviews = readLocalRecords<CustomerReviewData>(REVIEWS_KEY);
  writeLocalRecords(REVIEWS_KEY, [
    review,
    ...localReviews.filter((item) => item.bookingCode !== review.bookingCode),
  ]);
  return { ok: true, mode: 'local' };
}

export async function loadSavedAddresses(userId: string): Promise<DataServiceResult<SavedAddressData[]>> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { data, error } = await context.supabase
    .from('saved_addresses')
    .select('id, label, street, city, zip, is_default')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) {
    return {
      ok: false,
      error: error.message,
      mode: 'local',
    };
  }
  return {
    ok: true,
    data: (data ?? []).map((row) => ({
      id: String(row.id),
      label: String(row.label),
      street: String(row.street),
      city: String(row.city),
      zip: String(row.zip),
      isDefault: Boolean(row.is_default),
    })),
    mode: 'supabase',
  };
}

export async function saveSavedAddress(
  address: SavedAddressData,
  userId: string
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { error } = await context.supabase.from('saved_addresses').upsert(
    {
      id: address.id,
      user_id: context.userId,
      label: address.label,
      street: address.street,
      city: address.city,
      zip: address.zip,
      is_default: address.isDefault,
    }
  );
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export async function setRemoteDefaultSavedAddress(
  addressId: string,
  userId: string
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { data: address, error: lookupError } = await context.supabase
    .from('saved_addresses')
    .select('id')
    .eq('id', addressId)
    .eq('user_id', userId)
    .maybeSingle();
  if (lookupError) return { ok: false, error: lookupError.message, mode: 'local' };
  if (!address) return { ok: false, error: 'The saved address was not found.', mode: 'supabase' };

  const { error: clearError } = await context.supabase
    .from('saved_addresses')
    .update({ is_default: false })
    .eq('user_id', context.userId);
  if (clearError) return { ok: false, error: clearError.message, mode: 'local' };

  const { error } = await context.supabase
    .from('saved_addresses')
    .update({ is_default: true })
    .eq('id', addressId)
    .eq('user_id', context.userId);
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export async function deleteRemoteSavedAddress(
  addressId: string,
  userId: string
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { error } = await context.supabase
    .from('saved_addresses')
    .delete()
    .eq('id', addressId)
    .eq('user_id', context.userId);
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export async function loadNotifications(userId: string): Promise<DataServiceResult<LifeMarketNotification[]>> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { data, error } = await context.supabase
    .from('notifications')
    .select('id, type, title, body, metadata, read_at, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    return {
      ok: false,
      error: error.message,
      mode: 'local',
    };
  }
  const notifications: LifeMarketNotification[] = (data ?? [])
    .map((row) => ({
      id: String(row.id),
      type: String(row.type),
      title: String(row.title),
      body: String(row.body),
      metadata: row.metadata && typeof row.metadata === 'object'
        ? row.metadata as Record<string, unknown>
        : {},
      createdAt: String(row.created_at),
      readAt: row.read_at ? String(row.read_at) : undefined,
    }))
    .filter((notification) => !isProofNotification(notification));
  return {
    ok: true,
    data: notifications,
    mode: 'supabase',
  };
}

export async function saveNotification(
  notification: LifeMarketNotification,
  userId: string
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { error } = await context.supabase.from('notifications').upsert({
    id: notification.id,
    user_id: context.userId,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    metadata: notification.metadata,
    read_at: notification.readAt ?? null,
  });
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export async function markRemoteNotificationsRead(userId: string): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { error } = await context.supabase
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', context.userId)
    .is('read_at', null);
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export async function markRemoteNotificationRead(
  notificationId: string,
  userId: string,
  readAt: string,
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };

  const { error } = await context.supabase
    .from('notifications')
    .update({ read_at: readAt })
    .eq('user_id', context.userId)
    .eq('id', notificationId)
    .is('read_at', null);
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

export async function deleteRemoteReadNotifications(
  notificationIds: string[],
  userId: string,
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context || context.userId !== userId) return { ok: false, error: 'Your sign-in session changed.', mode: 'local' };
  if (notificationIds.length === 0) return { ok: true, mode: 'supabase' };

  const { error } = await context.supabase
    .from('notifications')
    .delete()
    .eq('user_id', context.userId)
    .in('id', notificationIds)
    .not('read_at', 'is', null);
  return error
    ? { ok: false, error: error.message, mode: 'local' }
    : { ok: true, mode: 'supabase' };
}

interface LocalAvailabilityStore {
  blocked: BlockedDate[];
  workingWeekdays: number[];
}

const availabilityKey = (proId: string) => `life-market-availability:${proId}`;

function readLocalAvailability(proId: string): LocalAvailabilityStore {
  if (typeof window === 'undefined') return { blocked: [], workingWeekdays: ALL_WEEKDAYS };
  try {
    const value = JSON.parse(window.localStorage.getItem(availabilityKey(proId)) ?? '{}') as Partial<LocalAvailabilityStore>;
    return {
      blocked: Array.isArray(value.blocked) ? value.blocked : [],
      workingWeekdays: Array.isArray(value.workingWeekdays) ? value.workingWeekdays : ALL_WEEKDAYS,
    };
  } catch {
    return { blocked: [], workingWeekdays: ALL_WEEKDAYS };
  }
}

function writeLocalAvailability(proId: string, store: LocalAvailabilityStore): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(availabilityKey(proId), JSON.stringify(store));
  window.dispatchEvent(new CustomEvent('life-market:availability-change'));
}

// Sample and signed-out demo Pros keep their availability in this browser only.
function usesLocalAvailability(proId: string, context: unknown): boolean {
  return proId.startsWith('sample-') || !context;
}

export async function loadProAvailability(
  proId: string,
  from: string,
  to: string
): Promise<ProAvailability> {
  const local = readLocalAvailability(proId);
  const supabase = getSupabaseClient();
  if (proId.startsWith('sample-') || !supabase) {
    return { booked: [], blocked: local.blocked, workingWeekdays: local.workingWeekdays };
  }
  const [booked, blocked, settings] = await Promise.all([
    supabase.rpc('get_pro_booked_slots', { p_pro_id: proId, p_from: from, p_to: to }),
    supabase.from('pro_blocked_dates').select('id, blocked_date, time_slot').eq('pro_id', proId)
      .gte('blocked_date', from).lte('blocked_date', to),
    supabase.from('pro_availability_settings').select('working_weekdays').eq('pro_id', proId).maybeSingle(),
  ]);
  const weekdays = settings.data?.working_weekdays;
  return {
    booked: booked.error
      ? []
      : ((booked.data ?? []) as Array<{ booked_date: string; time_slot: string }>).map((row) => ({
          date: String(row.booked_date),
          slot: String(row.time_slot),
        })),
    blocked: blocked.error
      ? []
      : ((blocked.data ?? []) as Array<{ id: string; blocked_date: string; time_slot: string | null }>).map((row) => ({
          id: row.id,
          date: String(row.blocked_date),
          slot: row.time_slot,
        })),
    workingWeekdays: Array.isArray(weekdays) ? weekdays.map(Number) : ALL_WEEKDAYS,
  };
}

export async function saveProBlockedDate(
  proId: string,
  date: string,
  slot: string | null
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (usesLocalAvailability(proId, context) || !context) {
    const store = readLocalAvailability(proId);
    if (!store.blocked.some((item) => item.date === date && item.slot === slot)) {
      writeLocalAvailability(proId, { ...store, blocked: [...store.blocked, { date, slot }] });
    }
    return { ok: true, mode: 'local' };
  }
  const { error } = await context.supabase.from('pro_blocked_dates').insert({
    pro_id: proId,
    blocked_date: date,
    time_slot: slot,
  });
  if (error && error.code !== '23505') return { ok: false, error: error.message, mode: 'supabase' };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('life-market:availability-change'));
  return { ok: true, mode: 'supabase' };
}

export async function removeProBlockedDate(
  proId: string,
  blocked: BlockedDate
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (usesLocalAvailability(proId, context) || !context) {
    const store = readLocalAvailability(proId);
    writeLocalAvailability(proId, {
      ...store,
      blocked: store.blocked.filter((item) => !(item.date === blocked.date && item.slot === blocked.slot)),
    });
    return { ok: true, mode: 'local' };
  }
  if (!blocked.id) return { ok: false, error: 'This blocked date is missing its ID.', mode: 'supabase' };
  const { error } = await context.supabase.from('pro_blocked_dates').delete().eq('id', blocked.id);
  if (error) return { ok: false, error: error.message, mode: 'supabase' };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('life-market:availability-change'));
  return { ok: true, mode: 'supabase' };
}

export async function saveProWorkingWeekdays(
  proId: string,
  weekdays: number[]
): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (usesLocalAvailability(proId, context) || !context) {
    writeLocalAvailability(proId, { ...readLocalAvailability(proId), workingWeekdays: weekdays });
    return { ok: true, mode: 'local' };
  }
  const { error } = await context.supabase.from('pro_availability_settings').upsert({
    pro_id: proId,
    working_weekdays: weekdays,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: error.message, mode: 'supabase' };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('life-market:availability-change'));
  return { ok: true, mode: 'supabase' };
}

export async function syncLocalCustomerData(): Promise<DataServiceResult> {
  const context = await authenticatedContext();
  if (!context) return { ok: true, mode: 'local' };

  const active = customerDataSyncs.get(context.userId);
  if (active) return active;
  const pending = syncCustomerData(context);
  customerDataSyncs.set(context.userId, pending);
  try {
    return await pending;
  } finally {
    if (customerDataSyncs.get(context.userId) === pending) customerDataSyncs.delete(context.userId);
  }
}

async function syncCustomerData(
  context: NonNullable<Awaited<ReturnType<typeof authenticatedContext>>>
): Promise<DataServiceResult> {
  const errors: string[] = [];
  const suppressed = new Set(readLocalRecords<string>(BOOKING_CONFLICTS_KEY));
  const localBookings = filterLocalBookingsForUser(
    readLocalBookings(),
    context.userId,
    context.userEmail,
  ).filter((booking) => !booking.providerId.startsWith('sample-'));
  const removedBookingCodes: string[] = [];
  const reconciledBookings: BookingData[] = [];
  let latestConflict: string | undefined;
  for (const booking of localBookings) {
    if (suppressed.has(`${context.userId}:${booking.code}`) ||
        readLocalRecords<string>(BOOKING_CONFLICTS_KEY).includes(`${context.userId}:${booking.code}`)) {
      const found = await context.supabase.from('bookings').select(BOOKING_COLUMNS)
        .eq('code', booking.code).maybeSingle();
      const data = found.data as unknown as BookingRecord | null;
      const error = found.error;
      if (error) {
        errors.push(`Booking ${booking.code}: Could not verify booking: ${error.message}`);
      } else if (data && data.code === booking.code &&
          (data.customer_id == null || data.customer_id === context.userId) &&
          (isResolvedBookingConflict(data) || isOwnPendingPaymentBooking(data, context.userId))) {
        const remote = fromRemoteRow(data, booking);
        clearResolvedConflicts(context.userId, [remote]);
        writeLocalBookings([remote, ...readLocalBookings().filter((item) => item.code !== booking.code)], false);
        reconciledBookings.push(remote);
      } else if (data && data.code === booking.code &&
          data.customer_id != null && String(data.customer_id) !== context.userId) {
        // The remote row belongs to another account: remove this booking from
        // the local cache and clear its conflict marker so it can never
        // re-trigger life-market-booking-sync-conflicts or re-render the sync banner.
        writeLocalBookings(
          readLocalBookings().filter((item) => item.code !== booking.code),
          false,
        );
        removedBookingCodes.push(booking.code);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('life-market:bookings-change', {
            detail: { removedBookingCodes: [booking.code] },
          }));
        }
        removeBookingConflict(context.userId, booking.code);
      }
      continue;
    }
    // Background sync reconciles/reads; do not write terminal (Completed)
    // bookings on refresh — they must not be re-inserted/updates that can trip
    // RLS (e.g., 403) or duplicate writes. Keep the local copy as-is.
    if (booking.status === 'Completed') {
      const remoteRow = await context.supabase
        .from('bookings')
        .select('id, customer_id')
        .eq('code', booking.code)
        .maybeSingle();
      if (remoteRow.error) {
        errors.push(`Booking ${booking.code}: Could not verify booking: ${remoteRow.error.message}`);
      }
      continue;
    }
    const result = await saveBooking(booking, false);
    if (result.conflict) removedBookingCodes.push(booking.code);
    if (result.data) reconciledBookings.push(result.data);
    if (!result.ok) {
      const error = `Booking ${booking.code}: ${result.error ?? 'Unknown error'}`;
      if (result.conflict) latestConflict = error;
      else errors.push(error);
    }
  }
  if (latestConflict) errors.push(latestConflict);
  if (localBookings.length > 0 && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('life-market:bookings-change', {
      detail: { removedBookingCodes, reconciledBookings },
    }));
  }

  return errors.length > 0
    ? { ok: false, error: errors.join(' '), mode: 'local' }
    : { ok: true, mode: 'supabase' };
}
