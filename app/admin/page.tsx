'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { useAdminAccess } from '../admin-access-provider';
import { fetchCommissionSettings, invalidateCommissionSettingsCache, PLATFORM_COMMISSION_PERCENT_DEFAULTS } from '@/lib/payout';
import { ImageLightbox } from '../media-ui';
import { adminBookingActionDisabledReason, adminBookingActionMessage, applyConfirmedPartialRefund, confirmedPartialRefund, isFullyRefunded, isPartialRefundReconciled, partialRefundAmountCents, refreshAdminBookingViews, remainingRefundCents, scheduleAdminOverviewRefresh, type AdminBooking, type AdminBookingAction, type AdminBookingOverview, type ConfirmedPartialRefund } from '@/lib/lifemarket/admin-bookings';
import { scheduleCheckoutConfig } from '@/lib/lifemarket/checkout';
import { backgroundCheckDisclosure, isBackgroundCheckStatus } from '@/lib/lifemarket/background-check';
import type { BackgroundCheckStatus } from '@/types/lifemarket';
import PlatformControls from './platform-controls';
import { BrandWordmark } from '../brand-wordmark';

type AdminTab = 'overview' | 'founding-pro' | 'commission' | 'bookings' | 'compliance';
type TierId = 'Bronze' | 'Silver' | 'Gold';
type FoundingFilter = 'pending' | 'approved' | 'rejected' | 'suspended';
type BookingAction = AdminBookingAction;

const PAYOUT_ACTION_HELP = {
  hold_payout: "Holds the pro's payout during review or dispute.",
  release_payout: 'Releases a held payout so it is eligible for the payout queue.',
} as const;

const TABS: Array<{ id: AdminTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'founding-pro', label: 'Founding Pros' },
  { id: 'commission', label: 'Commission & Tiers' },
  { id: 'bookings', label: 'Bookings & Disputes' },
  { id: 'compliance', label: 'Compliance & Logs' },
];

const TIERS: Array<{ id: TierId; label: string; defaultPercent: number }> = [
  { id: 'Bronze', label: 'Bronze Pro', defaultPercent: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze },
  { id: 'Silver', label: 'Silver Pro', defaultPercent: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Silver },
  { id: 'Gold', label: 'Gold Pro', defaultPercent: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Gold },
];

const CATEGORY_LABELS: Record<string, string> = {
  'home-cleaning': 'Home Cleaning',
  hvac: 'AC & HVAC',
  plumbing: 'Plumbing',
  electrical: 'Electrical & EV Charger',
  'handyman-tv': 'Handyman & TV Mounting',
  'junk-yard': 'Junk Removal & Yard Care',
};

const REGULATED = new Set(['hvac', 'plumbing', 'electrical']);

function money(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : '$0';
}

function moneyExact(value: number): string {
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateLabel(value: unknown): string {
  if (!value) return '—';
  const d = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function humanStatus(status: unknown): string {
  return String(status ?? 'pending').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function isTierId(value: unknown): value is TierId {
  return value === 'Bronze' || value === 'Silver' || value === 'Gold';
}

async function fetchAdminBookingView<T>(view: 'overview' | 'list', bookingId?: string): Promise<T> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error('Sign in again to load bookings.');
  const params = new URLSearchParams({ view });
  if (bookingId) params.set('bookingId', bookingId);
  const response = await fetch(`/api/admin/bookings?${params}`, {
    headers: { Authorization: `Bearer ${data.session.access_token}` },
    cache: 'no-store',
  });
  const result: T & { error?: string } = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Could not load bookings.');
  return result;
}

async function logAudit(action: string, targetType: 'pro' | 'commission_setting', targetId: string, oldValue: unknown, newValue: unknown): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) return;
  await supabase.from('admin_audit_log').insert({ admin_user_id: authData.user.id, action, target_type: targetType, target_id: targetId, old_value: oldValue ?? null, new_value: newValue ?? null });
}

function SectionCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4">
        <h2 className="text-base font-extrabold text-slate-900 sm:text-lg">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}


function OverviewTab({ onSelectTab, onInspectBooking, bookingOverview, onBookingOverviewChange }: {
  onSelectTab: (tab: AdminTab) => void;
  onInspectBooking: (bookingId: string) => void;
  bookingOverview: AdminBookingOverview | null;
  onBookingOverviewChange: (overview: AdminBookingOverview | null) => void;
}) {
  const supabase = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [kpis, setKpis] = useState<{ activePros: number; foundingPending: number }>({ activePros: 0, foundingPending: 0 });
  const [activity, setActivity] = useState<Array<{ id: string; text: string; at: string }>>([]);
  const load = useCallback(async () => {
    setLoading(true); setNotice('');
    if (!supabase) { setLoading(false); return; }
    const errs: string[] = [];
    const [bookingResult, pCount, fCount, pRecent, aRecent] = await Promise.all([
      fetchAdminBookingView<{ overview: AdminBookingOverview }>('overview')
        .then(({ overview }) => ({ overview, error: null }))
        .catch((error: unknown) => ({ overview: null, error: error instanceof Error ? error.message : 'Could not load bookings.' })),
      supabase.from('pros').select('id', { count: 'exact', head: true }).eq('status', 'approved'),
      supabase.from('pros').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('pros').select('id, full_name, business_name, status, created_at').order('created_at', { ascending: false }).limit(5),
      supabase.from('admin_audit_log').select('id, action, target_type, target_id, created_at').order('created_at', { ascending: false }).limit(5),
    ]);
    if (bookingResult.error) errs.push(`bookings: ${bookingResult.error}`);
    onBookingOverviewChange(bookingResult.overview);
    setKpis({ activePros: pCount.count ?? 0, foundingPending: fCount.count ?? 0 });
    setActivity([
      ...(pRecent.data ?? []).map((r) => ({ id: `pro-${r.id}`, text: `${r.full_name} (${r.business_name}) — ${humanStatus(r.status)}`, at: String(r.created_at ?? '') })),
      ...(aRecent.data ?? []).map((r) => ({ id: `audit-${r.id}`, text: `${humanStatus(r.action)} · ${r.target_type} · ${r.target_id}`, at: String(r.created_at ?? '') })),
    ].sort((a, b) => (a.at > b.at ? -1 : 1)).slice(0, 10));
    if (errs.length) setNotice(`Some overview data could not be loaded: ${errs.join('; ')}`);
    setLoading(false);
  }, [supabase, onBookingOverviewChange]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    return scheduleAdminOverviewRefresh(
      async () => (await fetchAdminBookingView<{ overview: AdminBookingOverview }>('overview')).overview,
      (overview) => { onBookingOverviewChange(overview); setRefreshError(''); },
      (error) => {
        onBookingOverviewChange(null);
        setRefreshError(`Could not refresh booking overview: ${error instanceof Error ? error.message : 'Unknown error.'}`);
      },
    );
  }, [onBookingOverviewChange]);
  const cards = [
    { label: 'Total Bookings', value: bookingOverview === null ? 'Unavailable' : String(bookingOverview.count), hint: 'All platform bookings' },
    { label: 'Gross Revenue', value: bookingOverview === null ? 'Unavailable' : moneyExact(bookingOverview.gross), hint: 'Booking totals before refunds' },
    { label: 'Refunds', value: bookingOverview === null ? 'Unavailable' : moneyExact(bookingOverview.refunds), hint: 'Full and partial refunds' },
    { label: 'Net Revenue', value: bookingOverview === null ? 'Unavailable' : moneyExact(bookingOverview.net), hint: 'Gross revenue minus refunds' },
    { label: 'Platform Commission Earned', value: bookingOverview === null ? 'Unavailable' : moneyExact(bookingOverview.commission), hint: 'Commission adjusted proportionally for refunds' },
    { label: 'Active Pros', value: String(kpis.activePros), hint: 'Approved pros' },
    { label: 'Pending Founding Pro Applications', value: String(kpis.foundingPending), hint: 'Awaiting review' },
  ];
  return (
    <div className="space-y-5">
      {notice && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{notice}</p>}
      {refreshError && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{refreshError}</p>}
      <PlatformControls section="overview" />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map((c) => (
          <div key={c.label} className="min-w-0 break-words rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{c.label}</p>
            <p className="mt-2 text-2xl font-extrabold text-slate-900">{loading ? '…' : c.value}</p>
            <p className="mt-1 text-xs text-slate-500">{c.hint}</p>
          </div>
        ))}
      </div>
      <SectionCard title="Refunded Customers" subtitle="Bookings with confirmed full or partial refunds.">
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : bookingOverview === null ? (
          <p className="text-sm text-slate-500">Refunded customers are unavailable.</p>
        ) : bookingOverview.refundedCustomers.length === 0 ? (
          <p className="text-sm text-slate-500">No refunded customers found.</p>
        ) : (
          <ul className="space-y-2">
            {bookingOverview.refundedCustomers.map((customer) => (
              <li key={customer.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-sm">
                <div>
                  <p className="font-semibold">{customer.customerName ?? 'Name unavailable'} · {customer.code ?? customer.id}</p>
                  <p className="text-slate-500">{customer.customerEmail ?? 'Email unavailable'} · Refunded: {moneyExact(customer.refundedAmount)}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">{customer.fullRefund ? 'Full Refund' : 'Partial Refund'}</span>
                  <button type="button" onClick={() => onInspectBooking(customer.id)} aria-label={`Inspect ${customer.code ?? customer.id}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold">Inspect</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <SectionCard title="Recent activity" subtitle="Latest pro applications and admin actions.">
          {loading ? <p className="text-sm text-slate-500">Loading…</p> : activity.length === 0 ? <p className="text-sm text-slate-500">No recent activity found.</p> : (
            <ul className="space-y-2 text-sm">
              {activity.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 last:border-0">
                  <span className="text-slate-800">{a.text}</span>
                  <span className="shrink-0 text-xs text-slate-400">{dateLabel(a.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        <SectionCard title="Quick actions" subtitle="Jump straight to the workflow you need.">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onSelectTab('founding-pro')} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white">Review Founding Pros</button>
            <button type="button" onClick={() => onSelectTab('commission')} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-400">Edit commissions</button>
            <button type="button" onClick={() => onSelectTab('bookings')} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-400">Open bookings</button>
            <button type="button" onClick={() => onSelectTab('compliance')} className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:border-emerald-400">Check compliance</button>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

interface FoundingPro {
  id: string; userId: string | null; fullName: string; businessName: string; category: string;
  zipCodes: string[]; cslbLicenseNumber: string; cslbVerified: boolean; insuranceVerified: boolean; status: string;
  isFoundingPro: boolean; promoEndsAt: string | null; rejectionReason: string | null;
  photos: Array<{ label: string; url: string | null; path: string | null }>;
  identityDocumentType: string | null; verificationStatus: string; verificationProvider: string;
  backgroundCheckStatus: BackgroundCheckStatus; backgroundCheckCheckedAt: string | null;
  backgroundCheckProvider: string | null;
  badgeTier: string;
  selfiePath: string | null;
  avatarUrl: string | null;
}

function localDateTime(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
}

function BackgroundCheckForm({ pro, busy, onSave }: {
  pro: FoundingPro;
  busy: boolean;
  onSave: (pro: FoundingPro, values: FormData) => Promise<void>;
}) {
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      void onSave(pro, new FormData(event.currentTarget));
    }} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <h4 className="text-sm font-bold text-slate-900">Background check record</h4>
      <p className="text-xs text-slate-600">{backgroundCheckDisclosure(pro.backgroundCheckStatus)}</p>
      <p className="text-xs text-slate-600">Record only the status, date, and provider name. Do not enter reports or findings.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold">Status
          <select name="status" defaultValue={pro.backgroundCheckStatus} disabled={busy} className="mt-1 block w-full rounded-lg border bg-white px-2 py-2">
            <option value="not_documented">Not documented</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
          </select>
        </label>
        <label className="text-xs font-semibold">Checked date and time
          <input name="checkedAt" type="datetime-local" step="0.001" defaultValue={localDateTime(pro.backgroundCheckCheckedAt)} disabled={busy} className="mt-1 block w-full rounded-lg border bg-white px-2 py-2" />
        </label>
        <label className="text-xs font-semibold">Provider name
          <input name="provider" maxLength={120} defaultValue={pro.backgroundCheckProvider ?? ''} disabled={busy} className="mt-1 block w-full rounded-lg border bg-white px-2 py-2" />
        </label>
      </div>
      <button type="submit" disabled={busy} className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Save background check</button>
    </form>
  );
}

function FoundingProTab() {
  const supabase = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<FoundingFilter>('pending');
  const [backgroundFilter, setBackgroundFilter] = useState<BackgroundCheckStatus | 'all'>('all');
  const [rows, setRows] = useState<FoundingPro[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setNotice('');
    if (!supabase) { setLoading(false); return; }
    let query = supabase.from('pros')
      .select('id, user_id, full_name, business_name, category, zip_codes, cslb_license_number, cslb_verified, insurance_verified, status, is_founding_pro, founding_pro_promo_ends_at, rejection_reason, badge_tier, avatar_url, verification_photo_path, verification_photo_front_path, verification_photo_back_path, verification_selfie_path, verification_vehicle_tool_path, identity_document_type, identity_document_front_path, identity_document_back_path, identity_selfie_path, verification_status, verification_provider, background_check_status, background_check_checked_at, background_check_provider, created_at');
    if (backgroundFilter !== 'all') query = query.eq('background_check_status', backgroundFilter);
    const { data, error } = await query.order('created_at', { ascending: false }).limit(200);
    if (error) { setNotice(`Could not load the review queue: ${error.message}`); setLoading(false); return; }
    if ((data ?? []).some((row) => !isBackgroundCheckStatus(row.background_check_status))) {
      setNotice('Could not load the review queue: an unrecognized background check status was returned.');
      setLoading(false);
      return;
    }
    const photoLabels = [
      ['Live selfie', 'identity_selfie_path'], ['ID front', 'identity_document_front_path'],
      ['ID back', 'identity_document_back_path'],
      ['Identity / selfie', 'verification_photo_path'], ['ID front', 'verification_photo_front_path'],
      ['ID back', 'verification_photo_back_path'], ['Selfie', 'verification_selfie_path'],
      ['Vehicle / tools', 'verification_vehicle_tool_path'],
    ] as const;
    const mapped: FoundingPro[] = await Promise.all((data ?? []).map(async (r) => {
      const rec = r as unknown as Record<string, unknown>;
      const docType = rec.identity_document_type;
      const seenPaths = new Set<string>();
      const photos = (await Promise.all(photoLabels.map(async ([label, key]) => {
        const raw = rec[key];
        const path = typeof raw === 'string' && raw ? raw : null;
        if (!path || seenPaths.has(path)) return null;
        seenPaths.add(path);
        const shownLabel = docType === 'passport' && key === 'identity_document_front_path' ? 'Passport' : label;
        const { data: signed } = await supabase.storage.from('life-market-pro-verification').createSignedUrl(path, 300);
        return { label: shownLabel, url: signed?.signedUrl ?? null, path };
      }))).filter((photo): photo is { label: string; url: string | null; path: string } => photo !== null);
      return {
        id: String(rec.id), userId: (rec.user_id as string | null) ?? null,
        fullName: String(rec.full_name ?? ''), businessName: String(rec.business_name ?? ''),
        category: String(rec.category ?? ''), zipCodes: Array.isArray(rec.zip_codes) ? (rec.zip_codes as string[]) : [],
        cslbLicenseNumber: String(rec.cslb_license_number ?? ''), cslbVerified: Boolean(rec.cslb_verified),
        insuranceVerified: Boolean(rec.insurance_verified),
        status: String(rec.status ?? 'pending'), isFoundingPro: Boolean(rec.is_founding_pro),
        promoEndsAt: (rec.founding_pro_promo_ends_at as string | null) ?? null,
        rejectionReason: (rec.rejection_reason as string | null) ?? null,
        identityDocumentType: typeof docType === 'string' ? docType : null,
        verificationStatus: String(rec.verification_status ?? 'pending_review'),
        verificationProvider: String(rec.verification_provider ?? 'manual_admin'),
        backgroundCheckStatus: r.background_check_status as BackgroundCheckStatus,
        backgroundCheckCheckedAt: typeof rec.background_check_checked_at === 'string' ? rec.background_check_checked_at : null,
        backgroundCheckProvider: typeof rec.background_check_provider === 'string' ? rec.background_check_provider : null,
        badgeTier: String(rec.badge_tier ?? 'none'),
        selfiePath: [rec.identity_selfie_path, rec.verification_photo_path, rec.verification_selfie_path]
          .find((path): path is string => typeof path === 'string' && path !== '') ?? null,
        avatarUrl: typeof rec.avatar_url === 'string' && rec.avatar_url ? rec.avatar_url : null,
        photos,
      };
    }));
    setRows(mapped);
    setLoading(false);
  }, [backgroundFilter, supabase]);
  const visible = useMemo(() => rows.filter((r) =>
    filter === 'pending' ? r.status === 'pending' || r.status === 'info_requested'
    : filter === 'approved' ? r.status === 'approved'
    : r.status === filter,
  ), [rows, filter]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function act(pro: FoundingPro, approved: boolean) {
    if (!supabase) return;
    setBusyId(pro.id); setNotice('');
    const approvedAt = new Date().toISOString();
    const promoEnds = new Date(Date.parse(approvedAt) + 60 * 24 * 60 * 60 * 1000).toISOString();
    const reason = (reasons[pro.id] ?? '').trim();
    const { data: reviewer } = await supabase.auth.getUser();
    const identityReview = pro.identityDocumentType
      ? {
          verification_status: approved ? 'approved' : 'rejected',
          verification_reviewed_at: approvedAt,
          verification_reviewed_by: reviewer.user?.id ?? null,
        }
      : {};

    // The avatar is copied before the status change so a Pro is never approved without it.
    const avatars = supabase.storage.from('life-market-pro-avatars');
    let publishedAvatar: { path: string; url: string } | null = null;
    if (approved && pro.selfiePath) {
      const { data: selfie, error: downloadError } = await supabase.storage.from('life-market-pro-verification').download(pro.selfiePath);
      let copyError = downloadError?.message ?? (!selfie ? 'The verification selfie is unavailable.' : null);
      if (selfie?.type && selfie.type !== 'image/jpeg') copyError = 'The verification selfie is not a JPEG. Please ask the Pro to retake it.';
      const path = `${pro.id}-${Date.parse(approvedAt)}.jpg`;
      if (!copyError && selfie) {
        const { error: uploadError } = await avatars.upload(path, selfie, { contentType: 'image/jpeg', upsert: true });
        copyError = uploadError?.message ?? null;
      }
      if (copyError) { setNotice(`${pro.fullName} was not approved. Could not publish the profile photo: ${copyError}`); setBusyId(null); return; }
      publishedAvatar = { path, url: avatars.getPublicUrl(path).data.publicUrl };
    } else if (approved && !pro.avatarUrl) {
      setNotice(`${pro.fullName} was not approved. This application has no verification selfie to publish.`);
      setBusyId(null);
      return;
    }

    const patch: Record<string, unknown> = approved
      // badge_tier only allows none/bronze/silver/gold; Founding Pro status lives in is_founding_pro.
      ? { ...identityReview, status: 'approved', is_founding_pro: true, founding_pro_approved_at: approvedAt, founding_pro_promo_ends_at: promoEnds, badge_tier: pro.badgeTier, rejection_reason: null, ...(publishedAvatar ? { avatar_url: publishedAvatar.url } : {}) }
      : { ...identityReview, status: 'rejected', rejection_reason: reason || null };
    const { data: updated, error } = await supabase.from('pros').update(patch).eq('id', pro.id).select('id').maybeSingle();
    if (error || !updated) {
      if (publishedAvatar) {
        // A lost response can hide a committed update, so keep the photo unless the row is confirmed not to use it.
        const { data: current, error: readError } = await supabase.from('pros').select('avatar_url').eq('id', pro.id).maybeSingle();
        if (!readError && current?.avatar_url !== publishedAvatar.url) {
          const { error: removeError } = await avatars.remove([publishedAvatar.path]);
          if (removeError) console.error('Unable to remove the unused Pro avatar:', removeError);
        }
      }
      setNotice(`Could not update ${pro.fullName}: ${error?.message ?? 'Pro was not available to this account.'}`);
      setBusyId(null);
      return;
    }
    const roleError = approved && pro.userId
      ? (await supabase.from('profiles').update({ role: 'pro' }).eq('id', pro.userId).eq('role', 'customer')).error
      : null;
    await logAudit(approved ? 'pro_approved_founding' : 'pro_rejected', 'pro', pro.id, { status: pro.status, is_founding_pro: pro.isFoundingPro }, patch);
    setBusyId(null);
    await load();
    setNotice(roleError
      ? `${pro.fullName} approved, but the account role could not be updated: ${roleError.message}`
      : approved ? `${pro.fullName} approved as Founding Pro. The recorded promotion end date is ${dateLabel(promoEnds)}; checkout does not yet apply a promotional rate.` : `${pro.fullName} rejected.`);
  }

  async function updatePro(pro: FoundingPro, patch: { status: 'suspended' } | { badge_tier: string } | { insurance_verified: boolean } | { cslb_verified: boolean }) {
    if (!supabase) { setNotice('Supabase is not configured.'); return; }
    setBusyId(pro.id); setNotice('');
    const { data, error } = await supabase.from('pros').update(patch).eq('id', pro.id).select('id').maybeSingle();
    if (error || !data) {
      setNotice(`Could not update ${pro.fullName}: ${error?.message ?? 'Pro was not available to this account.'}`);
      setBusyId(null);
      return;
    }
    await logAudit('pro_updated', 'pro', pro.id, { status: pro.status, badge_tier: pro.badgeTier, insurance_verified: pro.insuranceVerified, cslb_verified: pro.cslbVerified }, patch);
    setBusyId(null);
    await load();
    setNotice(`${pro.fullName} updated.`);
  }

  async function saveBackgroundCheck(pro: FoundingPro, values: FormData) {
    if (!supabase) { setNotice('Supabase is not configured.'); return; }
    const status = values.get('status');
    const checkedAt = values.get('checkedAt');
    const provider = values.get('provider');
    if (!isBackgroundCheckStatus(status) || typeof checkedAt !== 'string' || typeof provider !== 'string') {
      setNotice('Enter a valid background check record.');
      return;
    }
    const checkedDate = checkedAt ? new Date(checkedAt) : null;
    if (checkedDate && Number.isNaN(checkedDate.getTime())) {
      setNotice('Enter a valid background check date and time.');
      return;
    }
    const patch = {
      background_check_status: status,
      background_check_checked_at: checkedDate?.toISOString() ?? null,
      background_check_provider: provider.trim() || null,
    };
    if (patch.background_check_provider && patch.background_check_provider.length > 120) {
      setNotice('Provider name must be 120 characters or fewer.');
      return;
    }
    setBusyId(pro.id); setNotice('');
    const { data, error } = await supabase.from('pros').update(patch).eq('id', pro.id)
      .select('background_check_status, background_check_checked_at, background_check_provider').maybeSingle();
    if (error || !data || data.background_check_status !== patch.background_check_status
      || (data.background_check_checked_at ? Date.parse(data.background_check_checked_at) : null) !== (checkedDate?.getTime() ?? null)
      || data.background_check_provider !== patch.background_check_provider) {
      setNotice(`Could not save the background check for ${pro.fullName}: ${error?.message ?? 'The stored values did not match the requested changes.'}`);
      setBusyId(null);
      return;
    }
    await load();
    setBusyId(null);
    setNotice(`Background check record saved for ${pro.fullName}.`);
  }

  return (
    <div className="space-y-5">
      {notice && <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{notice}</p>}
      <SectionCard title="Founding Pros — review queue" subtitle="Approval assigns the Founding Pro badge and tier, records a 60-day promotion end date, and publishes the pro with their verification selfie as the public profile photo. Checkout does not yet apply a promotional rate.">
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Review filters">
          {(['pending', 'approved', 'rejected', 'suspended'] as FoundingFilter[]).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`rounded-xl px-4 py-2 text-sm font-bold capitalize ${filter === f ? 'bg-emerald-600 text-white' : 'border border-slate-200 text-slate-600 hover:border-emerald-300'}`}>{f}</button>
          ))}
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">Background check
            <select value={backgroundFilter} onChange={(event) => {
              const value = event.target.value;
              if (value === 'all' || isBackgroundCheckStatus(value)) setBackgroundFilter(value);
            }} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
              <option value="all">All</option><option value="not_documented">Not documented</option><option value="pending">Pending</option><option value="completed">Completed</option>
            </select>
          </label>
          <button type="button" onClick={() => void load()} className="ml-auto rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600">Refresh</button>
        </div>
        {loading ? <p className="text-sm text-slate-500">Loading queue…</p> : visible.length === 0 ? (
          <p className="text-sm text-slate-500">No {filter} applications.</p>
        ) : (
          <div className="space-y-4">
            {visible.map((pro) => (
              <article key={pro.id} className="rounded-2xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-extrabold text-slate-900">{pro.fullName} <span className="font-semibold text-slate-500">· {pro.businessName}</span></h3>
                    <p className="mt-1 text-sm text-slate-600">{CATEGORY_LABELS[pro.category] ?? pro.category} · ZIP {pro.zipCodes.join(', ') || '—'}{pro.cslbLicenseNumber ? ` · CSLB ${pro.cslbLicenseNumber}${pro.cslbVerified ? ' (verified)' : ''}` : ' · No CSLB on file'}</p>
                    <p className="mt-1 text-xs text-slate-500">{humanStatus(pro.status)}{pro.isFoundingPro ? ' · Founding Pro badge' : ''}{pro.promoEndsAt ? ` · Recorded promo end ${dateLabel(pro.promoEndsAt)}` : ''}{pro.rejectionReason ? ` · Reason: ${pro.rejectionReason}` : ''}</p>
                    {pro.identityDocumentType && <p className="mt-1 text-xs font-semibold text-slate-600">Identity: {pro.identityDocumentType === 'passport' ? 'Passport' : "Driver's License"} · {humanStatus(pro.verificationStatus)} · Provider: {humanStatus(pro.verificationProvider)}</p>}
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${pro.status === 'approved' ? 'bg-emerald-100 text-emerald-800' : pro.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{humanStatus(pro.status)}</span>
                </div>
                <label className="mt-3 flex items-start gap-2 text-sm font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={pro.insuranceVerified}
                    disabled={busyId === pro.id}
                    onChange={(event) => void updatePro(pro, { insurance_verified: event.target.checked })}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>
                    Insurance verified
                    <span className="block text-xs font-normal text-slate-500">Tick only after you have checked the Pro&apos;s proof of insurance.</span>
                  </span>
                </label>
                {pro.cslbLicenseNumber && (
                  <label className="mt-3 flex items-start gap-2 text-sm font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={pro.cslbVerified}
                      disabled={busyId === pro.id}
                      onChange={(event) => void updatePro(pro, { cslb_verified: event.target.checked })}
                      className="mt-0.5 h-4 w-4"
                    />
                    <span>
                      License verified
                      <span className="block text-xs font-normal text-slate-500">Tick only after you have checked license {pro.cslbLicenseNumber} with the CSLB.</span>
                    </span>
                  </label>
                )}
                <BackgroundCheckForm
                  key={`${pro.id}-${pro.backgroundCheckStatus}-${pro.backgroundCheckCheckedAt}-${pro.backgroundCheckProvider}`}
                  pro={pro} busy={busyId === pro.id} onSave={saveBackgroundCheck}
                />
                <div className="mt-3 flex flex-wrap gap-3">
                  {pro.photos.map((p) => (
                    <div key={p.label} className="text-center">
                      {p.url ? (
                        <button type="button" onClick={() => setPreview(p.url)} aria-label={`View ${p.label}`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.url} alt={p.label} className="h-32 w-32 rounded-xl border object-cover" loading="lazy" />
                        </button>
                      ) : (
                        <div className="flex h-32 w-32 items-center justify-center rounded-xl border border-dashed bg-slate-50 text-[10px] text-slate-400">No photo</div>
                      )}
                      <p className="mt-1 max-w-32 text-[10px] font-semibold text-slate-500">{p.label}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <label className="text-sm font-semibold">Pro badge
                    <select aria-label={`Pro badge for ${pro.fullName}`} value={pro.badgeTier} disabled={busyId === pro.id} onChange={(e) => void updatePro(pro, { badge_tier: e.target.value })} className="ml-2 rounded-xl border px-3 py-2">
                      <option value="none">None</option><option value="bronze">Bronze Pro</option><option value="silver">Silver Pro</option><option value="gold">Gold Pro</option>
                    </select>
                  </label>
                  {pro.status !== 'suspended' && <button type="button" disabled={busyId === pro.id} onClick={() => void updatePro(pro, { status: 'suspended' })} className="rounded-xl border border-rose-200 px-4 py-2 text-sm font-bold text-rose-700 disabled:opacity-50">Suspend Pro</button>}
                  <span className="text-xs text-slate-500">Badges are recalculated when booking, review, or verification data changes.</span>
                </div>
                {(pro.status === 'pending' || pro.status === 'info_requested') && (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input value={reasons[pro.id] ?? ''} onChange={(e) => setReasons((s) => ({ ...s, [pro.id]: e.target.value }))} placeholder="Optional rejection reason" className="w-full rounded-xl border px-3 py-2.5 text-sm sm:max-w-sm" />
                    <button type="button" disabled={busyId === pro.id} onClick={() => void act(pro, true)} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Approve (Founding Pro)</button>
                    <button type="button" disabled={busyId === pro.id} onClick={() => void act(pro, false)} className="rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Reject</button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </SectionCard>
      <ImageLightbox src={preview} onClose={() => setPreview(null)} />
    </div>
  );
}



function CommissionTab() {
  const supabase = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [rates, setRates] = useState<Record<TierId, string>>({ Bronze: String(PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze), Silver: String(PLATFORM_COMMISSION_PERCENT_DEFAULTS.Silver), Gold: String(PLATFORM_COMMISSION_PERCENT_DEFAULTS.Gold) });

  const load = useCallback(async () => {
    setLoading(true);
    if (!supabase) {
      setNotice('Supabase is not configured.');
      setLoading(false);
      return;
    }
    const { data, error } = await fetchCommissionSettings(supabase);
    if (error) { setNotice(`Could not load saved rates (${error.message}). Showing defaults.`); setLoading(false); return; }
    const next: Record<TierId, string> = { Bronze: String(PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze), Silver: String(PLATFORM_COMMISSION_PERCENT_DEFAULTS.Silver), Gold: String(PLATFORM_COMMISSION_PERCENT_DEFAULTS.Gold) };
    for (const row of data ?? []) {
      const tier = row.tier as unknown;
      if (isTierId(tier)) {
        const pct = Number(row.commission_rate) * 100;
        next[tier] = Number.isFinite(pct) ? String(pct) : next[tier];
      }
    }
    setRates(next);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function save() {
    if (!supabase) { setNotice('Supabase is not configured.'); return; }
    const parsed: Array<{ tier: TierId; percent: number }> = [];
    for (const t of TIERS) {
      const v = Number(rates[t.id]);
      if (!Number.isFinite(v) || v < 0 || v > 100) { setNotice(`${t.label} rate must be between 0 and 100.`); return; }
      parsed.push({ tier: t.id, percent: v });
    }
    setSaving(true); setNotice('');
    const rows = parsed.map((p) => ({ tier: p.tier, commission_rate: p.percent / 100, updated_at: new Date().toISOString() }));
    const { data: savedRows, error } = await supabase
      .from('admin_commission_settings')
      .upsert(rows, { onConflict: 'tier' })
      .select('tier, commission_rate');
    if (error) { setSaving(false); setNotice(`Save failed: ${error.message}`); return; }
    invalidateCommissionSettingsCache(supabase);
    const savedRates = { ...rates };
    for (const row of savedRows ?? []) {
      const tier: unknown = row.tier;
      const percent = Number(row.commission_rate) * 100;
      if (isTierId(tier) && Number.isFinite(percent)) savedRates[tier] = String(percent);
    }
    setRates(savedRates);
    await logAudit('commission_settings_updated', 'commission_setting', 'all_tiers', { bronze: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze, silver: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Silver, gold: PLATFORM_COMMISSION_PERCENT_DEFAULTS.Gold }, Object.fromEntries(parsed.map((p) => [p.tier, p.percent])));
    setSaving(false);
    setNotice('Commission rates saved to Supabase.');
  }

  return (
    <div className="space-y-5">
      {notice && <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{notice}</p>}
      <SectionCard title="Commission tiers" subtitle="Editable platform commission rates by loyalty tier. Defaults: Bronze 18%, Silver 16%, Gold 15%.">
        {loading ? <p className="text-sm text-slate-500">Loading saved rates…</p> : (
          <div className="space-y-3">
            {TIERS.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 p-3">
                <div className="min-w-36">
                  <p className="font-extrabold text-slate-900">{t.label}</p>
                  <p className="text-xs text-slate-500">Default {t.defaultPercent}%</p>
                </div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                  Rate %
                  <input type="number" min="0" max="100" step="0.1" value={rates[t.id]} onChange={(e) => setRates((s) => ({ ...s, [t.id]: e.target.value }))} className="w-28 rounded-xl border px-3 py-2 text-sm" aria-label={`${t.label} commission percent`} />
                </label>
                <span className="text-xs text-slate-400">Example payout on $500: {money(500 - 500 * (Number(rates[t.id]) || 0) / 100)}</span>
              </div>
            ))}
            <button type="button" disabled={saving} onClick={() => void save()} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save rates'}</button>
          </div>
        )}
      </SectionCard>
      <PlatformControls section="services" />
      <PlatformControls section="promotion" />
    </div>
  );
}

function BookingsTab({ paymentEnvironment, refreshOverview, bookingId, clearBookingFilter }: {
  paymentEnvironment: 'live' | 'test' | 'preview' | 'unknown';
  refreshOverview: () => Promise<void>;
  bookingId: string | null;
  clearBookingFilter: () => void;
}) {
  const supabase = getSupabaseClient();
  const [bookings, setBookings] = useState<AdminBooking[]>([]);
  const [disputeCases, setDisputeCases] = useState<Array<{ id: string; booking_id: string; status: string; reason: string; created_at: string }>>([]);
  const [disputeCasesByBooking, setDisputeCasesByBooking] = useState<Record<string, { id: string; status: string; reason: string }>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [actionSucceeded, setActionSucceeded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionForm, setActionForm] = useState<{ booking: AdminBooking; action: BookingAction; amount: string; reason: string } | null>(null);
  const [actionFormError, setActionFormError] = useState('');
  const [confirmedRefunds, setConfirmedRefunds] = useState<Record<string, ConfirmedPartialRefund>>({});

  const load = useCallback(async (background = false) => {
    if (!background) {
      setLoading(true);
      setNotice('');
      setActionSucceeded(false);
    }
    setLoadError(false);
    setActionForm(null);
    if (!supabase) {
      setLoading(false);
      setNotice('Supabase is not configured.');
      setLoadError(true);
      return { notice: 'Supabase is not configured.', failed: true };
    }

    try {
      const result = await fetchAdminBookingView<{ bookings: AdminBooking[]; notices: string[] }>('list', bookingId ?? undefined);
      setBookings(result.bookings);
      const { data: disputeRows, error: disputeError } = await supabase.from('disputes')
        .select('id, booking_id, status, reason, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      setDisputeCases((disputeRows ?? []) as Array<{ id: string; booking_id: string; status: string; reason: string; created_at: string }>);
      const disputeMap: Record<string, { id: string; status: string; reason: string }> = {};
      for (const dispute of disputeRows ?? []) {
        if (!disputeMap[dispute.booking_id]) {
          disputeMap[dispute.booking_id] = {
            id: dispute.id,
            status: dispute.status,
            reason: dispute.reason,
          };
        }
      }
      setDisputeCasesByBooking(disputeMap);
      setConfirmedRefunds((current) => Object.fromEntries(Object.entries(current).filter(([id, confirmation]) => {
        const row = result.bookings.find((item) => item.id === id);
        return !row || !isPartialRefundReconciled(row, confirmation);
      })));
      const message = [
        ...result.notices,
        ...(disputeError ? [`Disputes could not be loaded: ${disputeError.message}. Apply phase_w_dispute_center.sql.`] : []),
      ].join(' ');
      if (!background) setNotice(message);
      return { notice: message, failed: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not load bookings.';
      if (!background) setNotice(message);
      setLoadError(true);
      return { notice: message, failed: true };
    } finally {
      setLoading(false);
    }
  }, [supabase, bookingId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function resolveDispute(booking: AdminBooking) {
    if (!supabase) return;
    setBusyId(booking.id);
    setNotice('');
    setActionSucceeded(false);
    const { data, error } = await supabase.from('bookings').update({ dispute_status: 'resolved' })
      .eq('id', booking.id).select('id').maybeSingle();
    if (error || !data) {
      setNotice(`Could not resolve dispute ${booking.code ?? booking.id}: ${error?.message ?? 'Booking was not available to this account.'}`);
      setBusyId(null);
      return;
    }
    setBookings((current) => current.map((row) => row.id === booking.id ? { ...row, disputeStatus: 'resolved' } : row));
    setBusyId(null);
  }

  function openActionForm(booking: AdminBooking, action: BookingAction) {
    const pending = booking.pendingRefund?.action === action ? booking.pendingRefund : null;
    setActionForm({
      booking, action,
      amount: pending?.amount_cents != null ? (pending.amount_cents / 100).toFixed(2) : '',
      reason: pending?.reason ?? '',
    });
    setActionFormError('');
    setNotice('');
    setActionSucceeded(false);
  }

  async function performAction() {
    if (!actionForm) return;
    const { booking, action, amount, reason } = actionForm;
    setActionSucceeded(false);
    if (!supabase) { setNotice('Supabase is not configured.'); return; }
    const pendingAmount = booking.pendingRefund?.action === 'partial_refund' ? booking.pendingRefund.amount_cents : undefined;
    const amountCents = action === 'partial_refund' ? partialRefundAmountCents(amount, remainingRefundCents(booking), pendingAmount) : null;
    if (action === 'partial_refund') {
      if (amountCents === null) {
        setActionFormError(pendingAmount !== undefined
          ? 'Retry requires the original partial refund amount.'
          : 'Enter an amount greater than $0 and less than the remaining refundable amount, with at most two decimal places.');
        return;
      }
    }
    setActionFormError('');
    setBusyId(booking.id); setNotice('');
    try {
      const { data: session, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session.session?.access_token) throw new Error('Sign in again before performing this action.');
      const response = await fetch('/api/admin/bookings/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.session.access_token}` },
        body: JSON.stringify({ bookingId: booking.id, action, amountCents, ...(action === 'partial_refund' ? { reason } : {}) }),
      });
      const result: { code?: string; message?: string; error?: string; refundState?: string; refundAmountCents?: number; refundedAmountCents?: number; remainingAmountCents?: number } = await response.json();
      const confirmation = response.ok && action === 'partial_refund' ? confirmedPartialRefund(booking, result, amountCents) : null;
      const message = adminBookingActionMessage(booking, action, response.status, result, amountCents, confirmation);
      if (!response.ok) throw new Error(message);
      if (confirmation) setConfirmedRefunds((current) => ({ ...current, [booking.id]: confirmation }));
      setActionSucceeded(result.refundState !== 'pending');
      setNotice(message);
      const refresh = await refreshAdminBookingViews(() => load(true), refreshOverview);
      setActionSucceeded(result.refundState !== 'pending' && !refresh.failed);
      setNotice([message, refresh.notice].filter(Boolean).join(' '));
    } catch (error) {
      const message = error instanceof Error ? error.message : `Booking ${booking.id}: action failed.`;
      const refresh = await refreshAdminBookingViews(() => load(true), refreshOverview);
      setNotice([message, refresh.notice].filter(Boolean).join(' '));
    } finally { setBusyId(null); }
  }

  return (
    <div className="space-y-5">
      {notice && <p role="status" className={`rounded-xl p-3 text-sm ${actionSucceeded ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{notice}</p>}
      <SectionCard title="Bookings" subtitle={bookingId ? 'Showing the selected booking. Payout statuses do not move or stop funds.' : 'Review the 100 most recent bookings. Payout hold and release are administrative statuses only; they do not move or stop funds.'}>
        <div className="mb-4 flex justify-end gap-2">
          {bookingId && <button type="button" disabled={busyId !== null} onClick={clearBookingFilter} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 disabled:opacity-50">Show all bookings</button>}
          <button type="button" disabled={busyId !== null} onClick={() => void load()} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 disabled:opacity-50">Refresh</button>
        </div>
        {loading ? <p className="text-sm text-slate-500">Loading bookings…</p> : loadError && bookings.length === 0 ? (
          <p className="text-sm text-slate-500">Bookings could not be loaded.</p>
        ) : bookings.length === 0 ? (
          <p className="text-sm text-slate-500">No bookings found.</p>
        ) : (
          <div className="space-y-3">
                {bookings.map((row) => {
                  const confirmation = confirmedRefunds[row.id];
                  const booking = confirmation ? applyConfirmedPartialRefund(row, confirmation) : row;
                  return (
                  <article key={booking.id} className="grid min-w-0 gap-3 break-words rounded-xl border border-slate-200 p-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
                    {confirmation && (
                      <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 sm:col-span-2 xl:col-span-5">
                        Stripe confirmed the refund, but the booking list has not caught up. Refresh or reconcile before another refund.
                      </p>
                    )}
                    {isFullyRefunded(booking.paymentStatus, booking.totalAmount, booking.refundedAmount) && (
                      <p className="rounded-lg bg-amber-50 p-2 text-sm font-semibold text-amber-900 sm:col-span-2 xl:col-span-5">
                        Fully refunded: payout hold and release are locked.
                      </p>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase text-slate-500">Booking</p>
                      <p className="font-bold text-slate-800">{booking.code || booking.id}</p>
                      <p className="text-xs text-slate-500">ID: {booking.id}</p>
                      <p className="text-xs text-slate-500">Status: {booking.status ? humanStatus(booking.status) : 'Not set'}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase text-slate-500">Customer</p>
                      <p className="font-semibold">{booking.customerName ?? 'Name unavailable'}</p>
                      <p className="text-xs text-slate-500">Email: {booking.customerEmail ?? 'Unavailable'}</p>
                      <p className="text-xs text-slate-500">Account ID: {booking.customerId ?? 'Unavailable'}</p>
                      {booking.customerAccountName && booking.customerAccountName !== booking.customerName && (
                        <p className="text-xs text-slate-500">Account name: {booking.customerAccountName}</p>
                      )}
                      {booking.customerAccountEmail && booking.customerAccountEmail !== booking.customerEmail && (
                        <p className="text-xs text-slate-500">Account email: {booking.customerAccountEmail}</p>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase text-slate-500">Pro</p>
                      <p className="font-semibold">{booking.providerName ?? 'Name unavailable'}</p>
                      {booking.providerBusiness && <p className="text-xs text-slate-500">{booking.providerBusiness}</p>}
                      <p className="text-xs text-slate-500">Email: {booking.providerEmail ?? 'Unavailable'}</p>
                      <p className="text-xs text-slate-500">Pro ID: {booking.providerId ?? 'Unavailable'}</p>
                      <p className="text-xs text-slate-500">Account ID: {booking.providerUserId ?? 'Unavailable'}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase text-slate-500">Service / schedule</p>
                      <p>{booking.category ? CATEGORY_LABELS[booking.category] ?? booking.category : 'Service unavailable'}</p>
                      <p className="text-xs text-slate-500">{dateLabel(booking.serviceDate)} · {booking.timeSlot ? humanStatus(booking.timeSlot) : 'Time unavailable'}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold uppercase text-slate-500">Payment / payout</p>
                      <p>Total: {booking.totalAmount === null ? 'Unavailable' : money(booking.totalAmount)}</p>
                      <p className="text-xs text-slate-500">Commission: {booking.commissionAmount === null ? 'Unavailable' : money(booking.commissionAmount)}{booking.commissionRate === null ? '' : ` (${Number((booking.commissionRate * 100).toFixed(2))}%)`}</p>
                      <p className="text-xs text-slate-500">Pro payout: {booking.payoutAmount === null ? 'Unavailable' : money(booking.payoutAmount)}</p>
                      <p className="text-xs text-slate-500">Payment: {booking.paymentStatus ? humanStatus(booking.paymentStatus) : 'Not set'}</p>
                      <p className="text-xs text-slate-500">Payout status: {booking.payoutStatus ? humanStatus(booking.payoutStatus) : 'Unavailable'}</p>
                      {booking.refundedAmount !== null && <p className="text-xs text-slate-500">Refunded: {moneyExact(booking.refundedAmount)}</p>}
                      <p className="text-xs text-slate-500">Remaining refundable: {remainingRefundCents(booking) === null ? 'Unavailable' : moneyExact((remainingRefundCents(booking) ?? 0) / 100)}</p>
                      {booking.pendingRefund && <p className="mt-1 text-xs font-semibold text-amber-800">Pending: {humanStatus(booking.pendingRefund.action)}{booking.pendingRefund.amount_cents === null ? '' : ` ${money(booking.pendingRefund.amount_cents / 100)}`}</p>}
                      {booking.paymentStatus === 'refunded' && <p className="mt-1 text-xs font-semibold text-emerald-700">Already refunded</p>}
                      <div className="mt-2 flex flex-wrap gap-1">
                        {(['full_refund', 'partial_refund', 'hold_payout', 'release_payout'] as BookingAction[]).map((action) => {
                          const reason = loadError ? 'Refresh failed; reload before taking action.'
                            : confirmation && (action === 'full_refund' || action === 'partial_refund') ? 'Refund awaiting booking reconciliation.'
                              : adminBookingActionDisabledReason(booking, action, busyId !== null);
                          const reasonId = `${booking.id}-${action}-reason`;
                          return (
                            <div key={action}>
                              <button type="button" disabled={Boolean(reason)} aria-describedby={reason ? reasonId : undefined} onClick={() => openActionForm(booking, action)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold disabled:opacity-50">{booking.pendingRefund?.action === action ? `Retry ${humanStatus(action)}` : humanStatus(action)}</button>
                              {reason && <p id={reasonId} className="max-w-36 text-xs text-slate-500">{reason}</p>}
                            </div>
                          );
                        })}
                      </div>
                      <div className="mt-2 space-y-1 text-xs text-slate-500">
                        <p>Hold Payout: {PAYOUT_ACTION_HELP.hold_payout}</p>
                        <p>Release Payout: {PAYOUT_ACTION_HELP.release_payout}</p>
                        <p>These are administrative statuses; funds are not held or queued automatically.</p>
                      </div>
                      {actionForm?.booking.id === booking.id && (
                        <form className="mt-3 space-y-3 rounded-xl border border-slate-300 p-3" aria-label={`${humanStatus(actionForm.action)} for ${booking.code || booking.id}`} noValidate onSubmit={(event) => { event.preventDefault(); void performAction(); }}>
                          <p className="font-bold">{humanStatus(actionForm.action)} for {booking.code || booking.id}</p>
                          <p className="text-xs text-slate-600">
                            {actionForm.action.includes('payout') ? 'This changes administrative status only; no funds move.'
                              : booking.hasPaymentIntent ? `This may refund a ${paymentEnvironment.toUpperCase()} Stripe payment.` : 'No payment will be refunded.'}
                          </p>
                          {(actionForm.action === 'hold_payout' || actionForm.action === 'release_payout') && (
                            <>
                              <p className="text-xs text-slate-600">{PAYOUT_ACTION_HELP[actionForm.action]}</p>
                              <p className="text-xs text-slate-600">Funds are not held or queued automatically.</p>
                            </>
                          )}
                          {actionForm.action === 'partial_refund' && (
                            <>
                              <p className="text-xs">Remaining refundable: {remainingRefundCents(booking) === null ? 'Unavailable' : money((remainingRefundCents(booking) ?? 0) / 100)}</p>
                              <label className="block text-xs font-semibold">
                                Amount (USD)
                                <input type="number" inputMode="decimal" min="0.01" step="0.01" required readOnly={booking.pendingRefund?.action === 'partial_refund'} value={actionForm.amount} onChange={(event) => setActionForm({ ...actionForm, amount: event.target.value })} aria-invalid={Boolean(actionFormError)} aria-describedby={actionFormError ? `${booking.id}-refund-error` : undefined} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                              </label>
                              <label className="block text-xs font-semibold">
                                Reason (optional; stored internally)
                                <textarea maxLength={500} readOnly={booking.pendingRefund?.action === 'partial_refund'} value={actionForm.reason} onChange={(event) => setActionForm({ ...actionForm, reason: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                              </label>
                              {booking.pendingRefund?.action === 'partial_refund' && <p className="text-xs text-amber-800">Retry uses the original amount and reason.</p>}
                            </>
                          )}
                          {actionFormError && <p id={`${booking.id}-refund-error`} role="alert" className="text-xs text-rose-700">{actionFormError}</p>}
                          <div className="flex flex-wrap gap-2">
                            <button type="submit" disabled={busyId !== null} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">Confirm {humanStatus(actionForm.action)}</button>
                            <button type="button" disabled={busyId !== null} onClick={() => setActionForm(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-50">Cancel</button>
                          </div>
                        </form>
                      )}
                    </div>
                  </article>
                  );
                })}
          </div>
        )}
      </SectionCard>
      <SectionCard title="Disputes" subtitle="Review dispute statuses and resolve disputes after they have been handled.">
        {loading ? <p className="text-sm text-slate-500">Loading disputes…</p> : loadError && bookings.length === 0 ? (
          <p className="text-sm text-slate-500">Disputes could not be loaded.</p>
        ) : disputeCases.length === 0 && !bookings.some((booking) => booking.disputeStatus === 'opened') ? (
          <p className="text-sm text-slate-500">No dispute cases to review.</p>
        ) : (
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Booking</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Dispute status</th>
                  <th className="py-2 pr-3">Opened</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {disputeCases.map((dispute) => {
                  const booking = bookings.find((row) => row.id === dispute.booking_id);
                  return (
                  <tr key={dispute.id} className="border-b border-slate-100 align-top last:border-0">
                    <td className="py-3 pr-3">{booking?.code ?? dispute.booking_id}</td>
                    <td className="py-3 pr-3">{dispute.reason}</td>
                    <td className="py-3 pr-3">{dispute.status}</td>
                    <td className="py-3 pr-3">{new Date(dispute.created_at).toLocaleString()}</td>
                    <td className="py-3">
                      <a href={`/disputes/${dispute.id}`} className="inline-flex rounded-lg border border-violet-300 px-3 py-1.5 text-xs font-bold text-violet-800 hover:bg-violet-50">
                        Open case
                      </a>
                    </td>
                  </tr>
                );})}
                {bookings.filter((booking) => booking.disputeStatus === 'opened' && !disputeCasesByBooking[booking.id]).map((booking) => (
                  <tr key={`legacy-${booking.id}`} className="border-b border-slate-100 align-top last:border-0">
                    <td className="py-3 pr-3">{booking.code || booking.id}</td>
                    <td className="py-3 pr-3">Legacy dispute</td>
                    <td className="py-3 pr-3">Under Review</td>
                    <td className="py-3 pr-3">—</td>
                    <td className="py-3">
                      {booking.disputeStatus === 'opened' && (
                        <button type="button" disabled={busyId !== null || loadError} onClick={() => void resolveDispute(booking)} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                          {busyId === booking.id ? 'Saving…' : 'Mark resolved'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

type ComplianceBooking = {
  id: string;
  code: string;
  customerName: string;
  providerName: string;
  category: string;
  requiresCslb: boolean;
  licenseNumber: string;
  noticeAcknowledged: boolean;
};

type MaskedContactEvent = {
  id: string;
  bookingCode: string;
  customerName: string;
  category: string;
  content: string;
  createdAt: string;
};

type AuditEntry = {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  createdAt: string;
};

function ComplianceTab() {
  const supabase = getSupabaseClient();
  const [bookings, setBookings] = useState<ComplianceBooking[]>([]);
  const [maskedEvents, setMaskedEvents] = useState<MaskedContactEvent[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setNotice('');
    if (!supabase) {
      setLoading(false);
      setNotice('Supabase is not configured.');
      return;
    }

    const [bookingResult, messageResult, auditResult] = await Promise.all([
      supabase.from('bookings')
        .select('id, code, customer_name, provider_name, category, requires_cslb, cslb_license_number, cslb_notice_acknowledged')
        .order('created_at', { ascending: false }).limit(100),
      supabase.from('messages')
        .select('id, content, created_at, bookings(code, customer_name, category)')
        .eq('has_masked_contact', true).order('created_at', { ascending: false }).limit(100),
      supabase.from('admin_audit_log')
        .select('id, action, target_type, target_id, created_at')
        .order('created_at', { ascending: false }).limit(50),
    ]);

    const errors: string[] = [];
    if (bookingResult.error) errors.push(`compliance bookings: ${bookingResult.error.message}`);
    else {
      setBookings((bookingResult.data ?? []).map((row) => ({
        id: String(row.id),
        code: String(row.code ?? ''),
        customerName: String(row.customer_name ?? 'Unknown customer'),
        providerName: String(row.provider_name ?? 'Unknown pro'),
        category: String(row.category ?? ''),
        requiresCslb: Boolean(row.requires_cslb) || REGULATED.has(String(row.category ?? '')),
        licenseNumber: String(row.cslb_license_number ?? ''),
        noticeAcknowledged: Boolean(row.cslb_notice_acknowledged),
      })));
    }
    if (messageResult.error) errors.push(`masked-contact log: ${messageResult.error.message}`);
    else {
      setMaskedEvents((messageResult.data ?? []).map((row) => {
        const joinedBookings = Array.isArray(row.bookings) ? row.bookings : [];
        const booking = joinedBookings[0];
        return {
          id: String(row.id),
          bookingCode: String(booking?.code ?? 'Unknown'),
          customerName: String(booking?.customer_name ?? 'Unknown customer'),
          category: String(booking?.category ?? ''),
          content: String(row.content ?? ''),
          createdAt: String(row.created_at ?? ''),
        };
      }));
    }
    if (auditResult.error) errors.push(`admin audit log: ${auditResult.error.message}`);
    else {
      setAuditEntries((auditResult.data ?? []).map((row) => ({
        id: String(row.id),
        action: String(row.action ?? ''),
        targetType: String(row.target_type ?? ''),
        targetId: String(row.target_id ?? ''),
        createdAt: String(row.created_at ?? ''),
      })));
    }
    if (errors.length) setNotice(`Some compliance data could not be loaded: ${errors.join('; ')}`);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const regulatedBookings = bookings.filter((booking) => booking.requiresCslb);

  return (
    <div className="space-y-5">
      {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{notice}</p>}
      <div className="flex justify-end">
        <button type="button" onClick={() => void load()} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600">Refresh</button>
      </div>
      <SectionCard title="CSLB compliance" subtitle="Bookings flagged for regulated services or requiring a CSLB license.">
        {loading ? <p className="text-sm text-slate-500">Loading compliance records…</p> : regulatedBookings.length === 0 ? (
          <p className="text-sm text-slate-500">No regulated bookings found.</p>
        ) : (
          <div className="space-y-2">
            {regulatedBookings.map((booking) => {
              const compliant = booking.licenseNumber.trim().length > 0 && booking.noticeAcknowledged;
              return (
                <article key={booking.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-3">
                  <div>
                    <p className="font-bold text-slate-800">{booking.code || booking.id} · {CATEGORY_LABELS[booking.category] ?? booking.category}</p>
                    <p className="text-sm text-slate-600">{booking.customerName} · {booking.providerName}</p>
                    <p className="mt-1 text-xs text-slate-500">License: {booking.licenseNumber || 'Not recorded'} · CSLB notice: {booking.noticeAcknowledged ? 'Acknowledged' : 'Not acknowledged'}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${compliant ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{compliant ? 'Complete' : 'Needs review'}</span>
                </article>
              );
            })}
          </div>
        )}
      </SectionCard>
      <SectionCard title="Account and review moderation" subtitle="These actions require a moderation service; no account or review is changed by these controls.">
        <div className="flex flex-wrap gap-2">
          {['Freeze account', 'Suspend account', 'Hide Review'].map((action) => <button key={action} type="button" onClick={() => setNotice(`${action} is not configured. No account or review was changed.`)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold">{action}</button>)}
        </div>
      </SectionCard>
      <SectionCard title="Masked-contact log" subtitle="Messages where contact details were detected and masked.">
        {loading ? <p className="text-sm text-slate-500">Loading contact log…</p> : maskedEvents.length === 0 ? (
          <p className="text-sm text-slate-500">No masked-contact events found.</p>
        ) : (
          <ul className="space-y-2">
            {maskedEvents.map((event) => (
              <li key={event.id} className="rounded-xl border border-slate-200 p-3">
                <p className="flex flex-wrap justify-between gap-2 text-xs font-bold text-slate-700"><span>{event.bookingCode} · {event.customerName} · {CATEGORY_LABELS[event.category] ?? event.category}</span><span className="font-normal text-slate-400">{dateLabel(event.createdAt)}</span></p>
                <p className="mt-1 text-sm text-amber-800">{event.content}</p>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard title="Admin audit log" subtitle="Recent administrative changes.">
        {loading ? <p className="text-sm text-slate-500">Loading audit log…</p> : auditEntries.length === 0 ? (
          <p className="text-sm text-slate-500">No admin actions recorded.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {auditEntries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span className="font-semibold text-slate-700">{humanStatus(entry.action)} · {entry.targetType} · {entry.targetId}</span>
                <span className="text-xs text-slate-400">{dateLabel(entry.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

export default function AdminPage() {
  const canAccessAdmin = useAdminAccess();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [paymentEnvironment, setPaymentEnvironment] = useState<'live' | 'test' | 'preview' | 'unknown'>('unknown');
  const [bookingOverview, setBookingOverview] = useState<AdminBookingOverview | null>(null);

  const refreshBookingOverview = useCallback(async () => {
    try {
      const { overview } = await fetchAdminBookingView<{ overview: AdminBookingOverview }>('overview');
      setBookingOverview(overview);
    } catch (error) {
      setBookingOverview(null);
      throw error;
    }
  }, []);

  useEffect(() => {
    return scheduleCheckoutConfig(
      async (response, signal) => {
        const data: { paymentEnvironment?: string } = await response.json();
        if (!signal.aborted && (data.paymentEnvironment === 'live' || data.paymentEnvironment === 'test' || data.paymentEnvironment === 'preview')) setPaymentEnvironment(data.paymentEnvironment);
      },
      (error) => console.error('Could not determine payment environment:', error),
    );
  }, []);

  useEffect(() => {
    const syncTabFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const requestedTab = params.get('tab');
      if (TABS.some((tab) => tab.id === requestedTab)) setActiveTab(requestedTab as AdminTab);
      setBookingId(requestedTab === 'bookings' ? params.get('bookingId') : null);
    };
    syncTabFromUrl();
    window.addEventListener('popstate', syncTabFromUrl);
    return () => window.removeEventListener('popstate', syncTabFromUrl);
  }, []);

  function selectTab(tab: AdminTab, selectedBookingId?: string) {
    setActiveTab(tab);
    setBookingId(tab === 'bookings' ? selectedBookingId ?? null : null);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    if (tab === 'bookings' && selectedBookingId) url.searchParams.set('bookingId', selectedBookingId);
    else url.searchParams.delete('bookingId');
    window.history.replaceState(null, '', url);
  }

  if (!canAccessAdmin) {
    return (
      <main className="mx-auto w-full max-w-7xl px-4 py-10 sm:px-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-extrabold text-slate-900">Admin access required</h1>
          <p className="mt-2 text-sm text-slate-600">Sign in with an administrator account to open the Admin Console.</p>
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full min-w-0 max-w-7xl space-y-6 px-4 py-8 [overflow-wrap:anywhere] sm:px-6">
      <header>
        <p className="text-sm font-bold uppercase tracking-wide text-emerald-700"><BrandWordmark /></p>
        <h1 className="mt-1 text-3xl font-extrabold text-slate-900">Admin Console</h1>
        <p className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-bold ${paymentEnvironment === 'live' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>Payments: {paymentEnvironment === 'live' ? 'Live' : paymentEnvironment === 'test' ? 'Test / Sandbox' : paymentEnvironment === 'preview' ? 'Preview (no Stripe key)' : 'Unknown'}</p>
        <p className="mt-2 text-sm text-slate-600">Manage platform operations, payouts, bookings, and compliance.</p>
      </header>
      <div role="tablist" aria-label="Admin Console sections" className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            id={`admin-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`admin-panel-${tab.id}`}
            onClick={() => selectTab(tab.id)}
            className={`max-w-full rounded-xl px-4 py-2.5 text-sm font-bold ${activeTab === tab.id ? 'bg-emerald-600 text-white' : 'border border-slate-200 bg-white text-slate-600 hover:border-emerald-300'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <section id={`admin-panel-${activeTab}`} role="tabpanel" aria-labelledby={`admin-tab-${activeTab}`} className="min-w-0">
        {activeTab === 'overview' && <OverviewTab bookingOverview={bookingOverview} onBookingOverviewChange={setBookingOverview} onInspectBooking={(id) => {
          selectTab('bookings', id);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }} onSelectTab={(tab) => {
          selectTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }} />}
        {activeTab === 'founding-pro' && <FoundingProTab />}
        {activeTab === 'commission' && <CommissionTab />}
        {activeTab === 'bookings' && <BookingsTab paymentEnvironment={paymentEnvironment} refreshOverview={refreshBookingOverview} bookingId={bookingId} clearBookingFilter={() => selectTab('bookings')} />}
        {activeTab === 'compliance' && <ComplianceTab />}
      </section>
    </main>
  );
}
