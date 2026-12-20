'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import {
  CUSTOMER_DISPUTE_REASONS,
  OPEN_DISPUTE_STATUSES,
  PRO_DISPUTE_REASONS,
  isOpenDisputeStatus,
  type DisputeDecision,
  type DisputeRole,
  type DisputeStatus,
} from '@/lib/lifemarket/disputes';
import { useAdminAccess } from '../admin-access-provider';

const PAYOUT_NOTICE = 'Hold/Release Payout actions are administrative status markers only and do not trigger a separate bank transfer.';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_COUNT = 8;
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

type DisputeRow = {
  id: string;
  booking_id: string;
  opened_by: string;
  opened_by_role: DisputeRole;
  reason: string;
  description: string;
  timestamp_notes: string;
  exceptional_case: boolean;
  exceptional_reason: string;
  status: DisputeStatus;
  decision: DisputeDecision | null;
  decision_notes: string | null;
  refund_amount_cents: number | null;
  appeal_count: number;
  resolved_at: string | null;
  created_at: string;
};

type ActivityRow = {
  id: string;
  actor_id: string | null;
  actor_role: string;
  activity_type: string;
  body: string;
  occurred_at: string | null;
  created_at: string;
};

type EvidenceRow = {
  id: string;
  uploaded_by: string;
  file_path: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  created_at: string;
  signedUrl?: string;
};

type ThreadMessageRow = {
  id: string;
  booking_id: string;
  sender_role: 'customer' | 'pro';
  body: string | null;
  content: string | null;
  created_at: string;
  attachments: Array<{ id?: string; fileName?: string; file_name?: string; mimeType?: string; mime_type?: string }> | null;
};

type ChatSnapshotRow = {
  id: string;
  booking_id: string;
  source_message_id: string;
  snapshot_sender_role: 'customer' | 'pro';
  snapshot_content: string;
  message_created_at: string;
  attachment_refs: Array<{ id?: string; file_name?: string; mime_type?: string }>;
  captured_at: string;
};

type BookingRow = {
  id: string;
  code: string;
  category: string | null;
  service_date: string | null;
  accepted_date: string | null;
  preferred_date: string | null;
  accepted_time_slot: string | null;
  preferred_time_slot: string | null;
  customer_id: string | null;
  provider_id: string | null;
};

type AccountRole = DisputeRole | 'admin';
type BrowserSupabase = NonNullable<ReturnType<typeof getSupabaseClient>>;

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function statusStyle(status: DisputeStatus) {
  if (status === 'Resolved (Refunded / Adjusted)') return 'bg-emerald-100 text-emerald-900';
  if (status === 'Dismissed') return 'bg-slate-200 text-slate-800';
  if (status === 'External Chargeback') return 'bg-rose-100 text-rose-900';
  if (status === 'Needs Info') return 'bg-amber-100 text-amber-900';
  return 'bg-sky-100 text-sky-900';
}

function fmtDate(value: string | null) {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString();
}

function acceptedFiles(event: ChangeEvent<HTMLInputElement>): File[] {
  return Array.from(event.currentTarget.files ?? []);
}

async function roleForBooking(
  supabase: BrowserSupabase,
  userId: string,
  booking: Pick<BookingRow, 'customer_id' | 'provider_id'>,
): Promise<DisputeRole | null> {
  if (booking.customer_id === userId) return 'customer';
  if (!booking.provider_id) return null;
  const { data, error } = await supabase.from('pros').select('id')
    .eq('id', booking.provider_id).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Could not verify booking access: ${error.message}`);
  return data ? 'pro' : null;
}

async function uploadEvidence(
  supabase: BrowserSupabase,
  disputeId: string,
  userId: string,
  files: File[],
) {
  if (files.length > MAX_FILE_COUNT) throw new Error(`Choose no more than ${MAX_FILE_COUNT} files at a time.`);
  for (const file of files) {
    if (!ACCEPTED_TYPES.includes(file.type)) throw new Error(`${file.name}: choose a photo, PDF, or supported document.`);
    if (file.size < 1 || file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: each file must be 10 MB or smaller.`);
  }

  for (const file of files) {
    const extension = file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'file';
    const path = `${disputeId}/${userId}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from('life-market-dispute-evidence')
      .upload(path, file, { contentType: file.type, upsert: false });
    if (uploadError) throw new Error(`Could not upload ${file.name}: ${uploadError.message}`);

    const { error: recordError } = await supabase.from('dispute_evidence').insert({
      dispute_id: disputeId,
      uploaded_by: userId,
      file_path: path,
      file_name: file.name.slice(0, 255),
      mime_type: file.type,
      file_size_bytes: file.size,
    });
    if (recordError) {
      const { error: cleanupError } = await supabase.storage
        .from('life-market-dispute-evidence')
        .remove([path]);
      throw new Error(cleanupError
        ? `Could not save evidence details for ${file.name}: ${recordError.message}. File cleanup also failed: ${cleanupError.message}`
        : `Could not save evidence details for ${file.name}: ${recordError.message}`);
    }
  }
}

function RulesBox() {
  return (
    <section className="rounded-2xl border border-sky-200 bg-sky-50 p-5 text-sm text-slate-700">
      <h2 className="text-lg font-extrabold text-slate-900">How Disputes Are Decided</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed">
        <li><b>Opening window and single case:</b> Open a case within 72 hours of the completed or scheduled appointment. Only one open case is allowed per booking. Verified exceptional hidden or delayed home-service issues, such as leaks, remain subject to admin review. If a card chargeback is filed, the case is marked External Chargeback to prevent duplicate refunds.</li>
        <li><b>Response window:</b> The opposing party has 48 hours to submit evidence or a defense. After that, a decision is based on the records already available.</li>
        <li><b>Evidence hierarchy:</b> Decisions consider in-platform messages and booking scope, timestamped before/after or arrival photos, and written extra-scope approvals. Verbal claims are not valid. False or manipulated evidence may result in account suspension.</li>
        <li><b>Outcomes and accounting:</b> Full Refund sets commission to zero. Partial Refund reduces commission in proportion to refund divided by total. Dismissed leaves revenue and commission unchanged. Gross Revenue - Refunds = Net Revenue changes only when refunds are approved. A finalized case may be appealed once, with new verifiable evidence.</li>
        <li><b>Limits:</b> Life Market / Avelis LLC is not a technical inspector or insurer. For major property damage or legal disputes, platform records are preserved; final legal and insurance determinations remain outside the platform.</li>
      </ol>
    </section>
  );
}

export default function DisputeCenter({
  initialBookingId = '',
  disputeId = '',
}: {
  initialBookingId?: string;
  disputeId?: string;
}) {
  const router = useRouter();
  const isAdmin = useAdminAccess();
  const supabase = getSupabaseClient();
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<AccountRole | null>(null);
  const [responseWindowOpen, setResponseWindowOpen] = useState(false);
  const [cases, setCases] = useState<DisputeRow[]>([]);
  const [caseRow, setCaseRow] = useState<DisputeRow | null>(null);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [evidence, setEvidence] = useState<EvidenceRow[]>([]);
  const [chatSnapshots, setChatSnapshots] = useState<ChatSnapshotRow[]>([]);
  const [bookingMessages, setBookingMessages] = useState<ThreadMessageRow[]>([]);
  const [adminThread, setAdminThread] = useState<ThreadMessageRow[]>([]);
  const [selectedMessageIds, setSelectedMessageIds] = useState<string[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [booking, setBooking] = useState<BookingRow | null>(null);
  const [bookingId, setBookingId] = useState(initialBookingId);
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [timestampAt, setTimestampAt] = useState('');
  const [timestampNotes, setTimestampNotes] = useState('');
  const [exceptionalCase, setExceptionalCase] = useState(false);
  const [exceptionalReason, setExceptionalReason] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [reply, setReply] = useState('');
  const [replyTimestamp, setReplyTimestamp] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [appealMessage, setAppealMessage] = useState('');
  const [appealFiles, setAppealFiles] = useState<File[]>([]);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [partialAmount, setPartialAmount] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  const reasons = role === 'pro' ? PRO_DISPUTE_REASONS : CUSTOMER_DISPUTE_REASONS;
  const selectedReason = reasons.some((item) => item === reason) ? reason : reasons[0];
  const finalized = caseRow?.status === 'Resolved (Refunded / Adjusted)' || caseRow?.status === 'Dismissed';
  const isOpener = Boolean(role && caseRow && role === caseRow.opened_by_role);
  const responseDeadline = caseRow ? new Date(caseRow.created_at).getTime() + 48 * 60 * 60 * 1000 : 0;
  const canSendReply = Boolean(
    caseRow && isOpenDisputeStatus(caseRow.status) &&
    (isOpener || responseWindowOpen || caseRow.status === 'Needs Info'),
  );

  const loadCases = useCallback(async () => {
    if (!supabase) {
      setNotice('Supabase is not configured. Disputes are unavailable.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setNotice('');
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) {
      setSignedIn(false);
      setRole(null);
      setUserId('');
      setCases([]);
      setLoading(false);
      if (authError) setNotice(`Could not verify sign-in: ${authError.message}`);
      return;
    }
    setSignedIn(true);
    setUserId(authData.user.id);
    const { data: profile, error: profileError } = await supabase.from('profiles')
      .select('role').eq('id', authData.user.id).maybeSingle();
    if (profileError) {
      setNotice(`Could not load account role: ${profileError.message}`);
      setLoading(false);
      return;
    }
    const nextRole = profile?.role === 'customer' || profile?.role === 'pro' || profile?.role === 'admin'
      ? profile.role as AccountRole
      : null;
    setRole(nextRole);
    if (!disputeId) {
      const { data, error } = await supabase.from('disputes')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) setNotice(`Could not load disputes: ${error.message}`);
      else setCases((data ?? []) as DisputeRow[]);
      setLoading(false);
      return;
    }

    const { data: selectedCase, error: caseError } = await supabase.from('disputes')
      .select('*').eq('id', disputeId).maybeSingle();
    if (caseError || !selectedCase) {
      setNotice(caseError ? `Could not load dispute: ${caseError.message}` : 'This dispute was not found or is not available to your account.');
      setLoading(false);
      return;
    }
    const typedCase = selectedCase as DisputeRow;
    setCaseRow(typedCase);
    const deadline = Date.parse(typedCase.created_at) + 48 * 60 * 60 * 1000;
    setResponseWindowOpen(Number.isFinite(deadline) && Date.now() <= deadline);
    const [activityResult, evidenceResult, bookingResult, snapshotsResult] = await Promise.all([
      supabase.from('dispute_activity').select('*').eq('dispute_id', disputeId).order('created_at', { ascending: true }),
      supabase.from('dispute_evidence').select('*').eq('dispute_id', disputeId).order('created_at', { ascending: true }),
      supabase.from('bookings').select('id, code, category, service_date, accepted_date, preferred_date, accepted_time_slot, preferred_time_slot, customer_id, provider_id').eq('id', typedCase.booking_id).maybeSingle(),
      supabase.from('dispute_chat_snapshots').select('*').eq('dispute_id', disputeId).order('message_created_at', { ascending: true }),
    ]);
    const adminThreadResult = isAdmin
      ? await supabase.from('messages').select('id, booking_id, sender_role, body, content, created_at, attachments')
        .eq('booking_id', typedCase.booking_id).order('created_at', { ascending: true })
      : null;
    const loadErrors = [
      activityResult.error, evidenceResult.error, bookingResult.error, snapshotsResult.error, adminThreadResult?.error,
    ].filter(Boolean);
    if (loadErrors.length) setNotice(`Some case details could not load: ${loadErrors.map((error) => error?.message).join('; ')}`);
    setActivity((activityResult.data ?? []) as ActivityRow[]);
    setChatSnapshots((snapshotsResult.data ?? []) as ChatSnapshotRow[]);
    setAdminThread((adminThreadResult?.data ?? []) as ThreadMessageRow[]);
    setBooking(bookingResult.data as BookingRow | null);
    if (bookingResult.data && nextRole !== 'admin') {
      try {
        const participantRole = await roleForBooking(supabase, authData.user.id, bookingResult.data as BookingRow);
        if (participantRole) setRole(participantRole);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not verify booking access.');
      }
    }
    const evidenceRows = (evidenceResult.data ?? []) as EvidenceRow[];
    const signedEvidence = await Promise.all(evidenceRows.map(async (row) => {
      const { data, error } = await supabase.storage.from('life-market-dispute-evidence')
        .createSignedUrl(row.file_path, 600);
      if (error) console.error(`Could not create a temporary evidence link for ${row.file_name}:`, error);
      return { ...row, ...(error ? {} : { signedUrl: data.signedUrl }) };
    }));
    setEvidence(signedEvidence);
    setLoading(false);
  }, [disputeId, isAdmin, supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadCases(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCases]);

  useEffect(() => {
    if (!initialBookingId || !supabase || disputeId) return;
    let active = true;
    async function prepareBooking() {
      const { data: authData } = await supabase!.auth.getUser();
      if (!active || !authData.user) return;
      const { data: duplicate, error: duplicateError } = await supabase!.from('disputes')
        .select('id')
        .eq('booking_id', initialBookingId)
        .in('status', [...OPEN_DISPUTE_STATUSES])
        .maybeSingle();
      if (!active) return;
      if (duplicateError) {
        setNotice(`Could not check for an existing dispute: ${duplicateError.message}`);
        return;
      }
      if (duplicate?.id) {
        router.replace(`/disputes/${duplicate.id}`);
        return;
      }
      const { data, error } = await supabase!.from('bookings')
        .select('id, code, category, service_date, accepted_date, preferred_date, accepted_time_slot, preferred_time_slot, customer_id, provider_id')
        .eq('id', initialBookingId).maybeSingle();
      if (!active) return;
      if (error || !data) {
        setNotice(error ? `Could not load booking: ${error.message}` : 'This booking was not found or is not available to your account.');
        return;
      }
      setBooking(data as BookingRow);
      try {
        const participantRole = await roleForBooking(supabase!, authData.user.id, data as BookingRow);
        if (participantRole) setRole(participantRole);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not verify booking access.');
      }
    }
    void prepareBooking();
    return () => { active = false; };
  }, [initialBookingId, router, supabase, disputeId]);

  useEffect(() => {
    if (disputeId || !supabase || !userId || !isUuid(bookingId)) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setMessagesLoading(true);
      setBookingMessages([]);
      setSelectedMessageIds([]);
      void supabase.from('messages')
        .select('id, booking_id, sender_role, body, content, created_at, attachments')
        .eq('booking_id', bookingId)
        .order('created_at', { ascending: true })
        .then(({ data, error }) => {
          if (!active) return;
          if (error) {
            setNotice(`Could not load booking messages: ${error.message}`);
          } else {
            setBookingMessages((data ?? []) as ThreadMessageRow[]);
          }
          setMessagesLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [bookingId, disputeId, isAdmin, supabase, userId]);

  useEffect(() => {
    if (!caseRow || !responseWindowOpen) return;
    const remaining = responseDeadline - Date.now();
    const timer = window.setTimeout(() => setResponseWindowOpen(false), Math.max(remaining, 0));
    return () => window.clearTimeout(timer);
  }, [caseRow, responseDeadline, responseWindowOpen]);

  const relatedCases = cases;

  async function submitNewCase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !userId || !role || role === 'admin' || isAdmin) {
      setNotice('Sign in with a customer or Pro account to open a dispute.');
      return;
    }
    if (!isUuid(bookingId)) {
      setNotice('Enter a valid booking ID.');
      return;
    }
    const { data: selectedBooking, error: selectedBookingError } = await supabase.from('bookings')
      .select('id, code, category, service_date, accepted_date, preferred_date, accepted_time_slot, preferred_time_slot, customer_id, provider_id')
      .eq('id', bookingId).maybeSingle();
    if (selectedBookingError || !selectedBooking) {
      setNotice(selectedBookingError
        ? `Could not verify booking access: ${selectedBookingError.message}`
        : 'This booking was not found or is not available to your account.');
      return;
    }
    let openingRole: DisputeRole | null;
    try {
      openingRole = await roleForBooking(supabase, userId, selectedBooking as BookingRow);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not verify booking access.');
      return;
    }
    if (!openingRole) {
      setNotice('Only the customer or Pro connected to this booking can open its dispute.');
      return;
    }
    const validReasons = openingRole === 'pro' ? PRO_DISPUTE_REASONS : CUSTOMER_DISPUTE_REASONS;
    if (!validReasons.some((item) => item === selectedReason)) {
      setRole(openingRole);
      setReason(validReasons[0]);
      setNotice(`Choose a ${openingRole === 'pro' ? 'Pro' : 'customer'} reason for this booking, then submit again.`);
      return;
    }
    if (description.trim().length < 10) {
      setNotice('Describe the issue in at least 10 characters.');
      return;
    }
    if (exceptionalCase && exceptionalReason.trim().length < 40) {
      setNotice('Explain the exceptional hidden or delayed issue in at least 40 characters.');
      return;
    }
    setBusy(true);
    setNotice('');
    const timeLabel = timestampAt ? new Date(timestampAt).toISOString() : '';
    const savedTimestampNotes = [timeLabel, timestampNotes.trim()].filter(Boolean).join(' — ');
    const { data, error } = await supabase.from('disputes').insert({
      booking_id: bookingId,
      opened_by: userId,
      opened_by_role: openingRole,
      reason: selectedReason,
      description: description.trim(),
      timestamp_notes: savedTimestampNotes,
      exceptional_case: exceptionalCase,
      exceptional_reason: exceptionalCase ? exceptionalReason.trim() : '',
      selected_message_ids: selectedMessageIds,
    }).select('id').maybeSingle();
    if (error || !data) {
      const { data: existing, error: lookupError } = await supabase.from('disputes')
        .select('id').eq('booking_id', bookingId).in('status', [...OPEN_DISPUTE_STATUSES]).maybeSingle();
      setBusy(false);
      if (existing?.id) {
        router.push(`/disputes/${existing.id}`);
        return;
      }
      setNotice(error
        ? `Could not open dispute: ${error.message}${lookupError ? ` Existing-case check failed: ${lookupError.message}` : ''}`
        : 'The dispute could not be saved.');
      return;
    }
    if (files.length) {
      try {
        await uploadEvidence(supabase, data.id, userId, files);
      } catch (uploadError) {
        setBusy(false);
        setNotice(uploadError instanceof Error
          ? `The case was created, but evidence upload failed: ${uploadError.message}`
          : 'The case was created, but evidence upload failed.');
        return;
      }
    }
    router.push(`/disputes/${data.id}`);
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !caseRow || !userId || !role) return;
    if (reply.trim().length < 2) {
      setNotice('Add a message before submitting.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await uploadEvidence(supabase, caseRow.id, userId, replyFiles);
      const body = [replyTimestamp ? `Timestamp noted: ${new Date(replyTimestamp).toISOString()}` : '', reply.trim()]
        .filter(Boolean).join('\n\n');
      const { error } = await supabase.from('dispute_activity').insert({
        dispute_id: caseRow.id,
        actor_id: userId,
        actor_role: role,
        activity_type: 'message',
        body,
        occurred_at: replyTimestamp ? new Date(replyTimestamp).toISOString() : null,
      });
      if (error) throw new Error(error.message);
      setReply('');
      setReplyTimestamp('');
      setReplyFiles([]);
      await loadCases();
    } catch (error) {
      setNotice(error instanceof Error ? `Could not submit reply: ${error.message}` : 'Could not submit reply.');
    } finally {
      setBusy(false);
    }
  }

  async function submitAppeal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !caseRow || !userId || !role) return;
    if (appealMessage.trim().length < 10 || !appealFiles.length) {
      setNotice('Explain the new evidence (at least 10 characters) and attach at least one new, verifiable file.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await uploadEvidence(supabase, caseRow.id, userId, appealFiles);
      const { error } = await supabase.rpc('appeal_dispute', {
        p_dispute_id: caseRow.id,
        p_message: appealMessage.trim(),
      });
      if (error) throw new Error(error.message);
      setAppealFiles([]);
      setAppealMessage('');
      await loadCases();
    } catch (error) {
      setNotice(error instanceof Error ? `Could not submit appeal: ${error.message}` : 'Could not submit appeal.');
    } finally {
      setBusy(false);
    }
  }

  async function adminAction(action: 'status' | 'resolve', status?: string, decision?: DisputeDecision) {
    if (!supabase || !caseRow) return;
    if (decisionNotes.trim().length < 10) {
      setNotice('Enter administrative notes of at least 10 characters.');
      return;
    }
    const amountCents = decision === 'partial_refund' ? Math.round(Number(partialAmount) * 100) : null;
    if (decision === 'partial_refund' && (!Number.isSafeInteger(amountCents) || amountCents === null || amountCents <= 0)) {
      setNotice('Enter a valid partial refund amount in dollars and cents.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !sessionData.session?.access_token) throw new Error('Sign in again before updating a case.');
      const response = await fetch(`/api/admin/disputes/${caseRow.id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionData.session.access_token}`,
        },
        body: JSON.stringify(action === 'status'
          ? { action, status, note: decisionNotes }
          : { action, decision, amountCents, note: decisionNotes }),
      });
      const result = await response.json() as { error?: string; status?: string; refundState?: string };
      if (!response.ok) throw new Error(result.error ?? 'Could not update dispute.');
      setDecisionNotes('');
      setPartialAmount('');
      await loadCases();
      setNotice(result.refundState === 'pending'
        ? 'The refund is pending confirmation; the dispute has not been finalized.'
        : `Case updated${result.status ? `: ${result.status}` : ''}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update dispute.');
    } finally {
      setBusy(false);
    }
  }

  function onFilesChange(event: ChangeEvent<HTMLInputElement>, setSelected: (files: File[]) => void) {
    const selected = acceptedFiles(event);
    setSelected(selected);
    event.currentTarget.value = '';
  }

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/disputes" className="text-sm font-bold text-emerald-800 underline">Dispute Center</Link>
          <h1 className="mt-1 text-3xl font-extrabold text-slate-950">{disputeId ? 'Dispute case' : 'Disputes'}</h1>
          <p className="mt-2 text-sm text-slate-600">View case updates, submit evidence, and follow the decision process.</p>
        </div>
        {disputeId && <Link href="/disputes" className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold">All disputes</Link>}
      </header>

      {!disputeId && <RulesBox />}
      <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-950">{PAYOUT_NOTICE}</p>
      {notice && <p role="status" className="rounded-xl bg-slate-100 p-3 text-sm text-slate-800">{notice}</p>}

      {!signedIn && !loading && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="font-bold text-slate-900">Sign in to view or open a dispute.</p>
          <p className="mt-1 text-sm text-slate-600">Case records are visible only to the customer, the Pro, and authorized administrators.</p>
        </section>
      )}

      {loading ? <p className="rounded-xl bg-white p-5 text-sm text-slate-600">Loading dispute records…</p> : null}

      {!disputeId && signedIn && role && role !== 'admin' && !isAdmin && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-xl font-extrabold text-slate-900">Open Dispute</h2>
          <p className="mt-1 text-sm text-slate-600">Use the booking ID from your booking or Pro job details. Opening a dispute does not guarantee a refund or adjustment.</p>
          <form onSubmit={(event) => void submitNewCase(event)} className="mt-4 space-y-4">
            <label className="block text-sm font-semibold">
              Booking ID
              <input
                required
                readOnly={Boolean(initialBookingId)}
                value={bookingId}
                onChange={(event) => {
                  setBookingId(event.target.value.trim());
                  setBookingMessages([]);
                  setSelectedMessageIds([]);
                }}
                className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5 read-only:bg-slate-50"
              />
            </label>
            {booking && <p className="text-xs text-slate-500">Booking {booking.code} · {booking.category ?? 'Service'} · scheduled {booking.accepted_date ?? booking.preferred_date ?? booking.service_date ?? 'date unavailable'}</p>}
            <label className="block text-sm font-semibold">
              Reason
              <select value={selectedReason} onChange={(event) => setReason(event.target.value)} required className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5">
                {reasons.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">
              Short description
              <textarea required minLength={10} maxLength={5000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold">
                Timestamp notes — when did the issue happen?
                <input type="datetime-local" value={timestampAt} onChange={(event) => setTimestampAt(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5" />
              </label>
              <label className="block text-sm font-semibold">
                Additional timing details
                <textarea maxLength={2000} rows={2} value={timestampNotes} onChange={(event) => setTimestampNotes(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5" />
              </label>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <input type="checkbox" checked={exceptionalCase} onChange={(event) => setExceptionalCase(event.target.checked)} className="mt-1" />
              <span>Request admin review for an exceptional hidden or delayed home-service issue (for example, a leak discovered later). This is not automatic approval.</span>
            </label>
            {exceptionalCase && (
              <label className="block text-sm font-semibold">
                Explain the exceptional issue
                <textarea required minLength={40} maxLength={2000} rows={3} value={exceptionalReason} onChange={(event) => setExceptionalReason(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5" />
              </label>
            )}
            <label className="block text-sm font-semibold">
              Evidence — photos, invoices, or documents (up to 8 files, 10 MB each)
              <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => onFilesChange(event, setFiles)} className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm" />
            </label>
            <section className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-4">
              <h3 className="font-bold text-slate-900">Select in-platform messages to preserve</h3>
              <p className="text-xs text-slate-600">Selected messages are copied into an immutable case snapshot with their original sender and timestamp.</p>
              {messagesLoading ? <p className="text-sm text-slate-600">Loading booking messages…</p>
                : bookingMessages.length === 0 ? <p className="text-sm text-slate-600">No in-platform messages are available for this booking.</p>
                  : bookingMessages.map((message) => (
                    <label key={message.id} className="flex items-start gap-3 rounded-lg border border-sky-100 bg-white p-3 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedMessageIds.includes(message.id)}
                        onChange={(event) => setSelectedMessageIds((current) => event.target.checked
                          ? [...current, message.id]
                          : current.filter((id) => id !== message.id))}
                        className="mt-1"
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-slate-600">{message.sender_role === 'pro' ? 'Pro' : 'Customer'} · {fmtDate(message.created_at)}</span>
                        <span className="mt-1 block whitespace-pre-wrap break-words text-slate-800">{message.body || message.content || ''}</span>
                        {message.attachments?.length ? (
                          <span className="mt-1 block text-xs text-slate-500">
                            Attachments: {message.attachments.map((attachment) => attachment.fileName ?? attachment.file_name ?? 'Attachment').join(', ')}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  ))}
            </section>
            <p className="text-sm font-semibold text-amber-900">{PAYOUT_NOTICE}</p>
            <button type="submit" disabled={busy || !bookingId || !reason} className="rounded-xl bg-emerald-700 px-5 py-3 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Submitting…' : 'Submit Dispute'}</button>
          </form>
        </section>
      )}

      {!disputeId && signedIn && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-xl font-extrabold text-slate-900">Your dispute cases</h2>
          {relatedCases.length === 0 ? <p className="mt-3 text-sm text-slate-500">No dispute cases are available for this account.</p> : (
            <ul className="mt-3 space-y-3">
              {relatedCases.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
                  <div>
                    <p className="font-bold text-slate-900">{item.reason} · Booking {item.booking_id}</p>
                    <p className="mt-1 text-xs text-slate-500">Opened {fmtDate(item.created_at)}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${statusStyle(item.status)}`}>{item.status}</span>
                  <Link href={`/disputes/${item.id}`} className="rounded-lg border border-emerald-300 px-3 py-2 text-xs font-bold text-emerald-800">View case</Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {disputeId && caseRow && (
        <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Booking {booking?.code ?? caseRow.booking_id}</p>
              <h2 className="mt-1 text-xl font-extrabold text-slate-900">{caseRow.reason}</h2>
              <p className="mt-2 text-sm text-slate-700">{caseRow.description}</p>
              {caseRow.timestamp_notes && <p className="mt-2 text-xs text-slate-600"><b>Timestamp notes:</b> {caseRow.timestamp_notes}</p>}
              {caseRow.exceptional_case && <p className="mt-2 text-xs text-amber-800"><b>Exceptional review requested:</b> {caseRow.exceptional_reason}</p>}
              <p className="mt-2 text-xs text-slate-500">Opened {fmtDate(caseRow.created_at)} · {caseRow.opened_by_role === 'pro' ? 'Pro' : 'Customer'} case</p>
            </div>
            <span className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${statusStyle(caseRow.status)}`}>{caseRow.status}</span>
          </div>

          {caseRow.status === 'External Chargeback' && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">An external card chargeback is recorded. Do not issue a duplicate refund through Life Market while it is active.</p>}

          <section aria-labelledby="case-timeline-title">
            <h3 id="case-timeline-title" className="text-lg font-bold text-slate-900">Case timeline</h3>
            {activity.length === 0 ? <p className="mt-2 text-sm text-slate-500">No timeline updates yet.</p> : (
              <ol className="mt-3 space-y-3 border-l-2 border-slate-200 pl-4">
                {activity.map((item) => (
                  <li key={item.id} className="relative rounded-xl bg-slate-50 p-3">
                    <span className="absolute -left-[1.42rem] top-4 h-3 w-3 rounded-full border-2 border-white bg-emerald-600" />
                    <p className="text-xs font-bold text-slate-800">{item.actor_role === 'admin' ? 'Life Market Admin' : item.actor_role === 'system' ? 'System' : item.actor_role === 'pro' ? 'Pro' : 'Customer'} · {item.activity_type.replaceAll('_', ' ')}</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{item.body}</p>
                    {item.occurred_at && <p className="mt-1 text-xs text-slate-500">Incident time: {fmtDate(item.occurred_at)}</p>}
                    <p className="mt-1 text-[11px] text-slate-500">{fmtDate(item.created_at)}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="case-evidence-title">
            <h3 id="case-evidence-title" className="text-lg font-bold text-slate-900">Evidence attachments</h3>
            {chatSnapshots.length > 0 && (
              <div className="mt-3 space-y-3">
                <h4 className="font-bold text-slate-800">Preserved in-platform message snapshots</h4>
                {chatSnapshots.map((snapshot) => (
                  <article key={snapshot.id} className="rounded-xl border border-sky-200 bg-sky-50 p-3">
                    <p className="text-xs font-bold text-slate-700">
                      {snapshot.snapshot_sender_role === 'pro' ? 'Pro' : 'Customer'} · Original time {fmtDate(snapshot.message_created_at)} · Preserved {fmtDate(snapshot.captured_at)}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{snapshot.snapshot_content}</p>
                    {snapshot.attachment_refs.length > 0 && (
                      <p className="mt-2 text-xs text-slate-600">
                        Original message attachments: {snapshot.attachment_refs.map((item) => item.file_name ?? 'Attachment').join(', ')}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
            {evidence.length === 0 ? <p className="mt-2 text-sm text-slate-500">No attachments have been submitted.</p> : (
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {evidence.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                    <div className="min-w-0">
                      <p className="break-all text-sm font-semibold text-slate-800">{item.file_name}</p>
                      <p className="text-xs text-slate-500">{Math.ceil(item.file_size_bytes / 1024)} KB · {fmtDate(item.created_at)}</p>
                    </div>
                    {item.signedUrl
                      ? <a href={item.signedUrl} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg border border-emerald-300 px-3 py-2 text-xs font-bold text-emerald-800">Open</a>
                      : <span className="shrink-0 text-xs text-rose-700">Unavailable</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {isAdmin && (
            <section aria-labelledby="admin-booking-thread-title" className="rounded-xl border border-violet-200 bg-violet-50 p-4">
              <h3 id="admin-booking-thread-title" className="text-lg font-bold text-violet-950">Full booking message thread · read-only</h3>
              <p className="mt-1 text-xs text-slate-600">This is the complete in-platform thread for the linked booking. Messages are shown for review and cannot be changed here.</p>
              {adminThread.length === 0 ? <p className="mt-3 text-sm text-slate-600">No messages are available for this booking.</p> : (
                <ol className="mt-3 max-h-[34rem] space-y-3 overflow-y-auto">
                  {adminThread.map((message) => (
                    <li key={message.id} className="rounded-lg border border-violet-100 bg-white p-3">
                      <p className="text-xs font-bold text-slate-600">{message.sender_role === 'pro' ? 'Pro' : 'Customer'} · {fmtDate(message.created_at)}</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">{message.body || message.content || ''}</p>
                      {message.attachments?.length ? (
                        <ul className="mt-2 space-y-1 text-xs text-slate-600">
                          {message.attachments.map((attachment, index) => (
                            <li key={attachment.id ?? `${message.id}-attachment-${index}`}>
                              Attachment: {attachment.fileName ?? attachment.file_name ?? 'Unnamed file'}
                              {attachment.mimeType ?? attachment.mime_type ? ` · ${attachment.mimeType ?? attachment.mime_type}` : ''}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {canSendReply && role && role !== 'admin' && (
            <form onSubmit={(event) => void submitReply(event)} className="space-y-3 rounded-xl border border-slate-200 p-4">
              <h3 className="font-bold text-slate-900">Add evidence or reply</h3>
              {!isOpener && <p className="text-xs text-slate-600">Response deadline: {fmtDate(new Date(responseDeadline).toISOString())}</p>}
              <label className="block text-sm font-semibold">Message or defense<textarea required minLength={2} maxLength={5000} rows={3} value={reply} onChange={(event) => setReply(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
              <label className="block text-sm font-semibold">Timestamp for this update (optional)<input type="datetime-local" value={replyTimestamp} onChange={(event) => setReplyTimestamp(event.target.value)} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2.5" /></label>
              <label className="block text-sm font-semibold">Evidence attachments<input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => onFilesChange(event, setReplyFiles)} className="mt-1 block w-full rounded-xl border border-slate-300 p-2 text-sm" /></label>
              <button type="submit" disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Submitting…' : 'Add to case'}</button>
            </form>
          )}
          {!canSendReply && isOpenDisputeStatus(caseRow.status) && !isOpener && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The 48-hour response window has closed. The case may be decided using the evidence already on record.</p>}

          {finalized && caseRow.appeal_count === 0 && role && role !== 'admin' && (
            <form onSubmit={(event) => void submitAppeal(event)} className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <h3 className="font-bold text-amber-950">Appeal once with new evidence</h3>
              <p className="text-sm text-amber-900">A finalized case can be appealed one time only. New, verifiable evidence is required.</p>
              <label className="block text-sm font-semibold">Explain what the new evidence establishes<textarea required minLength={10} maxLength={2000} rows={3} value={appealMessage} onChange={(event) => setAppealMessage(event.target.value)} className="mt-1 block w-full rounded-xl border border-amber-300 bg-white px-3 py-2.5" /></label>
              <label className="block text-sm font-semibold">New evidence<input type="file" required multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => onFilesChange(event, setAppealFiles)} className="mt-1 block w-full rounded-xl border border-amber-300 bg-white p-2 text-sm" /></label>
              <button type="submit" disabled={busy} className="rounded-lg bg-amber-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Submitting…' : 'Submit appeal'}</button>
            </form>
          )}
          {finalized && caseRow.appeal_count > 0 && <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-700">The one-time appeal has already been used.</p>}

          {isAdmin && (
            <section className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-4">
              <h3 className="text-lg font-bold text-violet-950">Admin decision</h3>
              <p className="text-xs text-slate-700">Record the evidence-based status or outcome. A refund decision is finalized only after Stripe confirms the refund.</p>
              {!finalized && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {(['Under Review', 'Needs Info', 'External Chargeback'] as const).map((nextStatus) => (
                      <button key={nextStatus} type="button" disabled={busy} onClick={() => void adminAction('status', nextStatus)} className="rounded-lg border border-violet-300 bg-white px-3 py-2 text-xs font-bold text-violet-900 disabled:opacity-50">{nextStatus}</button>
                    ))}
                  </div>
                  {caseRow.status === 'External Chargeback' && <p className="text-sm font-semibold text-rose-800">Refund outcomes are disabled while an external card chargeback is active.</p>}
                  <label className="block text-sm font-semibold">Administrative / decision notes (required, 10–2000 characters)<textarea minLength={10} maxLength={2000} rows={3} value={decisionNotes} onChange={(event) => setDecisionNotes(event.target.value)} className="mt-1 block w-full rounded-xl border border-violet-200 bg-white px-3 py-2" /></label>
                  <div className="flex flex-wrap items-end gap-2">
                    <button type="button" disabled={busy || caseRow.status === 'External Chargeback'} onClick={() => void adminAction('resolve', undefined, 'full_refund')} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Full Refund</button>
                    <label className="text-xs font-semibold">Partial refund (USD)<input type="number" min="0.01" step="0.01" value={partialAmount} onChange={(event) => setPartialAmount(event.target.value)} className="mt-1 block w-32 rounded-lg border border-violet-200 bg-white px-2 py-2" /></label>
                    <button type="button" disabled={busy || caseRow.status === 'External Chargeback'} onClick={() => void adminAction('resolve', undefined, 'partial_refund')} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Partial Refund</button>
                    <button type="button" disabled={busy} onClick={() => void adminAction('resolve', undefined, 'dismissed')} className="rounded-lg border border-slate-400 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:opacity-50">Dismiss</button>
                  </div>
                  <p className="text-xs font-semibold text-slate-700">Accounting: Gross Revenue - Refunds = Net Revenue; commissions change only with approved refunds.</p>
                </>
              )}
              {finalized && <p className="text-sm text-slate-700">Final decision: {caseRow.decision ?? 'Not recorded'}{caseRow.decision_notes ? ` — ${caseRow.decision_notes}` : ''}</p>}
            </section>
          )}
          <p className="text-xs font-semibold text-amber-900">{PAYOUT_NOTICE}</p>
        </section>
      )}
    </main>
  );
}
