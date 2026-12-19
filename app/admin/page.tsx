'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { useAdminAccess } from '../admin-access-provider';
import { fetchCommissionSettings, invalidateCommissionSettingsCache, PLATFORM_COMMISSION_PERCENT_DEFAULTS } from '@/lib/payout';
import { ImageLightbox } from '../media-ui';
import { loadAdminBookings, type AdminBooking } from '@/lib/lifemarket/admin-bookings';
import { scheduleCheckoutConfig } from '@/lib/lifemarket/checkout';
import PlatformControls from './platform-controls';

type AdminTab = 'overview' | 'founding-pro' | 'commission' | 'bookings' | 'compliance';
type TierId = 'Bronze' | 'Silver' | 'Gold';
type FoundingFilter = 'pending' | 'approved' | 'rejected' | 'suspended';
type BookingAction = 'full_refund' | 'partial_refund' | 'hold_payout' | 'release_payout';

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


function OverviewTab({ onSelectTab }: { onSelectTab: (tab: AdminTab) => void }) {
  const supabase = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [kpis, setKpis] = useState({ bookings: 0, gross: 0, commission: 0, activePros: 0, foundingPending: 0 });
  const [activity, setActivity] = useState<Array<{ id: string; text: string; at: string }>>([]);
  const load = useCallback(async () => {
    setLoading(true); setNotice('');
    if (!supabase) { setLoading(false); return; }
    const errs: string[] = [];
    const [bCount, bRows, pCount, fCount, pRecent, aRecent] = await Promise.all([
      supabase.from('bookings').select('id', { count: 'exact', head: true }),
      supabase.from('bookings').select('total_amount, platform_fee').limit(1000),
      supabase.from('pros').select('id', { count: 'exact', head: true }).eq('status', 'approved'),
      supabase.from('pros').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('pros').select('id, full_name, business_name, status, created_at').order('created_at', { ascending: false }).limit(5),
      supabase.from('admin_audit_log').select('id, action, target_type, target_id, created_at').order('created_at', { ascending: false }).limit(5),
    ]);
    if (bCount.error) errs.push(`bookings count: ${bCount.error.message}`);
    if (bRows.error) errs.push(`bookings: ${bRows.error.message}`);
    const rows = bRows.data ?? [];
    const gross = rows.reduce((s, r) => s + Number(r.total_amount ?? 0), 0);
    const commission = rows.reduce((s, r) => {
      const fee = Number(r.platform_fee ?? 0);
      return s + (Number.isFinite(fee) && fee > 0 ? fee : Number(r.total_amount ?? 0) * (PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze / 100));
    }, 0);
    setKpis({ bookings: bCount.count ?? 0, gross, commission, activePros: pCount.count ?? 0, foundingPending: fCount.count ?? 0 });
    setActivity([
      ...(pRecent.data ?? []).map((r) => ({ id: `pro-${r.id}`, text: `${r.full_name} (${r.business_name}) — ${humanStatus(r.status)}`, at: String(r.created_at ?? '') })),
      ...(aRecent.data ?? []).map((r) => ({ id: `audit-${r.id}`, text: `${humanStatus(r.action)} · ${r.target_type} · ${r.target_id}`, at: String(r.created_at ?? '') })),
    ].sort((a, b) => (a.at > b.at ? -1 : 1)).slice(0, 10));
    if (errs.length) setNotice(`Some overview data could not be loaded: ${errs.join('; ')}`);
    setLoading(false);
  }, [supabase]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  const cards = [
    { label: 'Total Bookings', value: String(kpis.bookings), hint: 'All platform bookings' },
    { label: 'Gross Revenue', value: money(kpis.gross), hint: 'Sum of booking totals' },
    { label: 'Platform Commission Earned', value: money(kpis.commission), hint: 'Sum of platform fees' },
    { label: 'Active Pros', value: String(kpis.activePros), hint: 'Approved pros' },
    { label: 'Pending Founding Pro Applications', value: String(kpis.foundingPending), hint: 'Awaiting review' },
  ];
  return (
    <div className="space-y-5">
      {notice && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{notice}</p>}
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
  zipCodes: string[]; cslbLicenseNumber: string; cslbVerified: boolean; status: string;
  isFoundingPro: boolean; promoEndsAt: string | null; rejectionReason: string | null;
  photos: Array<{ label: string; url: string | null; path: string | null }>;
  identityDocumentType: string | null; verificationStatus: string; verificationProvider: string;
  badgeTier: string;
}

function FoundingProTab() {
  const supabase = getSupabaseClient();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<FoundingFilter>('pending');
  const [rows, setRows] = useState<FoundingPro[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setNotice('');
    if (!supabase) { setLoading(false); return; }
    const { data, error } = await supabase.from('pros')
      .select('id, user_id, full_name, business_name, category, zip_codes, cslb_license_number, cslb_verified, status, is_founding_pro, founding_pro_promo_ends_at, rejection_reason, badge_tier, verification_photo_path, verification_photo_front_path, verification_photo_back_path, verification_selfie_path, verification_vehicle_tool_path, identity_document_type, identity_document_front_path, identity_document_back_path, identity_selfie_path, verification_status, verification_provider, created_at')
      .order('created_at', { ascending: false }).limit(200);
    if (error) { setNotice(`Could not load the review queue: ${error.message}`); setLoading(false); return; }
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
        status: String(rec.status ?? 'pending'), isFoundingPro: Boolean(rec.is_founding_pro),
        promoEndsAt: (rec.founding_pro_promo_ends_at as string | null) ?? null,
        rejectionReason: (rec.rejection_reason as string | null) ?? null,
        identityDocumentType: typeof docType === 'string' ? docType : null,
        verificationStatus: String(rec.verification_status ?? 'pending_review'),
        verificationProvider: String(rec.verification_provider ?? 'manual_admin'),
        badgeTier: String(rec.badge_tier ?? 'none'),
        photos,
      };
    }));
    setRows(mapped);
    setLoading(false);
  }, [supabase]);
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
    const patch: Record<string, unknown> = approved
      ? { ...identityReview, status: 'approved', is_founding_pro: true, founding_pro_approved_at: approvedAt, founding_pro_promo_ends_at: promoEnds, loyalty_tier: 'Founding Pro', cslb_verified: pro.cslbLicenseNumber ? true : pro.cslbVerified, rejection_reason: null }
      : { ...identityReview, status: 'rejected', rejection_reason: reason || null };
    const { error } = await supabase.from('pros').update(patch).eq('id', pro.id);
    if (error) { setNotice(`Could not update ${pro.fullName}: ${error.message}`); setBusyId(null); return; }
    if (approved && pro.userId) await supabase.from('profiles').update({ role: 'pro' }).eq('id', pro.userId).eq('role', 'customer');
    await logAudit(approved ? 'pro_approved_founding' : 'pro_rejected', 'pro', pro.id, { status: pro.status, is_founding_pro: pro.isFoundingPro }, patch);
    setNotice(approved ? `${pro.fullName} approved as Founding Pro. The recorded promotion end date is ${dateLabel(promoEnds)}; checkout does not yet apply a promotional rate.` : `${pro.fullName} rejected.`);
    setBusyId(null); void load();
  }

  async function updatePro(pro: FoundingPro, patch: { status: 'suspended' } | { badge_tier: string }) {
    if (!supabase) { setNotice('Supabase is not configured.'); return; }
    setBusyId(pro.id); setNotice('');
    const { data, error } = await supabase.from('pros').update(patch).eq('id', pro.id).select('id').maybeSingle();
    if (error || !data) {
      setNotice(`Could not update ${pro.fullName}: ${error?.message ?? 'Pro was not available to this account.'}`);
      setBusyId(null);
      return;
    }
    await logAudit('pro_updated', 'pro', pro.id, { status: pro.status, badge_tier: pro.badgeTier }, patch);
    setBusyId(null);
    await load();
    setNotice(`${pro.fullName} updated.`);
  }

  return (
    <div className="space-y-5">
      {notice && <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{notice}</p>}
      <SectionCard title="Founding Pros — review queue" subtitle="Approval assigns the Founding Pro badge and tier, records a 60-day promotion end date, and publishes the pro. Checkout does not yet apply a promotional rate.">
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Review filters">
          {(['pending', 'approved', 'rejected', 'suspended'] as FoundingFilter[]).map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`rounded-xl px-4 py-2 text-sm font-bold capitalize ${filter === f ? 'bg-emerald-600 text-white' : 'border border-slate-200 text-slate-600 hover:border-emerald-300'}`}>{f}</button>
          ))}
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

function BookingsTab({ paymentEnvironment }: { paymentEnvironment: 'live' | 'test' | 'preview' | 'unknown' }) {
  const supabase = getSupabaseClient();
  const [bookings, setBookings] = useState<AdminBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice('');
    setLoadError(false);
    if (!supabase) {
      setLoading(false);
      setNotice('Supabase is not configured.');
      setLoadError(true);
      return 'Supabase is not configured.';
    }

    const result = await loadAdminBookings(supabase);
    setBookings(result.bookings);
    const message = result.error ?? result.notices.join(' ');
    setNotice(message);
    setLoadError(Boolean(result.error));
    setLoading(false);
    return message;
  }, [supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function resolveDispute(booking: AdminBooking) {
    if (!supabase) return;
    setBusyId(booking.id);
    setNotice('');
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

  async function performAction(booking: AdminBooking, action: BookingAction, retryCents?: number | null) {
    if (!supabase) { setNotice('Supabase is not configured.'); return; }
    let amountCents: number | null = retryCents ?? null;
    if (action === 'partial_refund' && booking.hasPaymentIntent && amountCents === null) {
      const input = window.prompt(`Partial refund amount in USD for booking ${booking.id}:`);
      if (input === null) return;
      const value = input.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(value)) { setNotice(`Booking ${booking.id}: enter a valid dollar amount with at most two decimal places.`); return; }
      const [dollars, decimals = ''] = value.split('.');
      amountCents = Number(dollars) * 100 + Number((decimals + '00').slice(0, 2));
      if (!Number.isSafeInteger(amountCents) || amountCents <= 0) { setNotice(`Booking ${booking.id}: refund amount must be positive.`); return; }
    }
    const label = humanStatus(action);
    const amountLabel = amountCents === null ? '' : ` (${money(amountCents / 100)})`;
    const warning = action.includes('payout') ? 'This only changes administrative status; no funds move.'
      : booking.hasPaymentIntent ? `This may refund a ${paymentEnvironment.toUpperCase()} Stripe payment.` : 'No payment will be refunded.';
    if (!window.confirm(`${label}${amountLabel} for booking ${booking.id}? ${warning}`)) return;
    setBusyId(booking.id); setNotice('');
    try {
      const { data: session, error: sessionError } = await supabase.auth.getSession();
      if (sessionError || !session.session?.access_token) throw new Error('Sign in again before performing this action.');
      const response = await fetch('/api/admin/bookings/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.session.access_token}` },
        body: JSON.stringify({ bookingId: booking.id, action, amountCents }),
      });
      const result: { message?: string; error?: string } = await response.json();
      if (!response.ok) throw new Error(result.error ?? `Booking ${booking.id}: action failed.`);
      const refreshNotice = await load();
      setNotice([result.message ?? `Booking ${booking.id}: ${label} completed.`, refreshNotice].filter(Boolean).join(' '));
    } catch (error) {
      const message = error instanceof Error ? error.message : `Booking ${booking.id}: action failed.`;
      try {
        const refreshNotice = await load();
        setNotice([message, refreshNotice].filter(Boolean).join(' '));
      } catch (refreshError) {
        console.error('Could not refresh bookings after an action:', refreshError);
        setNotice(`${message} Could not refresh bookings; reload before retrying.`);
      }
    } finally { setBusyId(null); }
  }

  return (
    <div className="space-y-5">
      {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{notice}</p>}
      <SectionCard title="Bookings" subtitle="Review the 100 most recent bookings. Payout hold and release are administrative statuses only; they do not move or stop funds.">
        <div className="mb-4 flex justify-end">
          <button type="button" onClick={() => void load()} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600">Refresh</button>
        </div>
        {loading ? <p className="text-sm text-slate-500">Loading bookings…</p> : loadError ? (
          <p className="text-sm text-slate-500">Bookings could not be loaded.</p>
        ) : bookings.length === 0 ? (
          <p className="text-sm text-slate-500">No bookings found.</p>
        ) : (
          <div className="space-y-3">
                {bookings.map((booking) => (
                  <article key={booking.id} className="grid min-w-0 gap-3 break-words rounded-xl border border-slate-200 p-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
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
                      {booking.refundedAmount !== null && <p className="text-xs text-slate-500">Refunded: {money(booking.refundedAmount)}</p>}
                      {booking.pendingRefund && <p className="mt-1 text-xs font-semibold text-amber-800">Pending: {humanStatus(booking.pendingRefund.action)}{booking.pendingRefund.amount_cents === null ? '' : ` ${money(booking.pendingRefund.amount_cents / 100)}`}</p>}
                      <div className="mt-2 flex flex-wrap gap-1">
                        {(['full_refund', 'partial_refund', 'hold_payout', 'release_payout'] as BookingAction[]).map((action) => (
                          <button key={action} type="button" disabled={!booking.paymentDetailsAvailable || busyId !== null || Boolean(booking.pendingRefund && action.includes('refund') && booking.pendingRefund.action !== action)} onClick={() => void performAction(booking, action, booking.pendingRefund?.action === action ? booking.pendingRefund.amount_cents : undefined)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold disabled:opacity-50">{booking.pendingRefund?.action === action ? `Retry ${humanStatus(action)}` : humanStatus(action)}</button>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
          </div>
        )}
      </SectionCard>
      <SectionCard title="Disputes" subtitle="Review dispute statuses and resolve disputes after they have been handled.">
        {loading ? <p className="text-sm text-slate-500">Loading disputes…</p> : loadError ? (
          <p className="text-sm text-slate-500">Disputes could not be loaded.</p>
        ) : bookings.length === 0 ? (
          <p className="text-sm text-slate-500">No bookings to review.</p>
        ) : (
          <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Booking</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Pro</th>
                  <th className="py-2 pr-3">Dispute status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((booking) => (
                  <tr key={booking.id} className="border-b border-slate-100 align-top last:border-0">
                    <td className="py-3 pr-3">{booking.code || booking.id}</td>
                    <td className="py-3 pr-3">{booking.customerName ?? 'Name unavailable'}</td>
                    <td className="py-3 pr-3">{booking.providerName ?? 'Name unavailable'}</td>
                    <td className="py-3 pr-3">{!booking.disputeAvailable ? 'Unavailable' : booking.disputeStatus ? humanStatus(booking.disputeStatus) : 'Not set'}</td>
                    <td className="py-3">
                      {booking.disputeStatus === 'opened' && (
                        <button type="button" disabled={busyId !== null} onClick={() => void resolveDispute(booking)} className="rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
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
  const [paymentEnvironment, setPaymentEnvironment] = useState<'live' | 'test' | 'preview' | 'unknown'>('unknown');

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
      const requestedTab = new URLSearchParams(window.location.search).get('tab');
      if (TABS.some((tab) => tab.id === requestedTab)) setActiveTab(requestedTab as AdminTab);
    };
    syncTabFromUrl();
    window.addEventListener('popstate', syncTabFromUrl);
    return () => window.removeEventListener('popstate', syncTabFromUrl);
  }, []);

  function selectTab(tab: AdminTab) {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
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
        <p className="text-sm font-bold uppercase tracking-wide text-emerald-700">Life Market</p>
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
        {activeTab === 'overview' && <OverviewTab onSelectTab={(tab) => {
          selectTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }} />}
        {activeTab === 'founding-pro' && <FoundingProTab />}
        {activeTab === 'commission' && <CommissionTab />}
        {activeTab === 'bookings' && <BookingsTab paymentEnvironment={paymentEnvironment} />}
        {activeTab === 'compliance' && <ComplianceTab />}
      </section>
    </main>
  );
}
