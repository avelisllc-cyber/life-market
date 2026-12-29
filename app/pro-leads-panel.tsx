"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { LeadsQueryError, categoryLabel, formatSupabaseError, listPublicLeads, unlockLead, type LeadPublicRow } from "@/lib/supabase/leads";
import { getLeadCopy } from "@/lib/lifemarket/lead-copy";
import type { UnlockOutcome } from "@/lib/lifemarket/unlock-errors";
import { useLanguage } from "./language-provider";

const WALLET_COLUMNS = "provider_id,credit_balance_cents";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type WalletRow = {
  provider_id: string;
  credit_balance_cents: number;
};

type Notice = { tone: "success" | "warning"; text: string } | null;

function formatCredits(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function earlyAccessLabel(until: string | null | undefined, now: number, format: (h: number, m: number) => string): string | null {
  if (!until) return null;
  const end = Date.parse(until);
  if (!Number.isFinite(end) || end <= now) return null;
  const minutes = Math.floor((end - now) / 60_000);
  return format(Math.floor(minutes / 60), minutes % 60);
}

export default function ProLeadsPanel({ providerId }: { providerId: string | null }) {
  const { language } = useLanguage();
  const copy = getLeadCopy(language);
  const [wallet, setWallet] = useState<WalletRow | null>(null);
  const [leads, setLeads] = useState<LeadPublicRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [now, setNow] = useState(() => Date.now());

  const loadWallet = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase || !providerId) return;
    // provider_wallets.provider_id is a UUID column; skip the query for non-UUID demo ids to avoid Postgres 22P02.
    if (!UUID_RE.test(providerId)) return;
    const { data, error } = await supabase
      .from("provider_wallets")
      .select(WALLET_COLUMNS)
      .eq("provider_id", providerId)
      .maybeSingle();
    if (error) {
      const detail = formatSupabaseError("provider_wallets", error);
      console.error(detail);
      setLoadError(`${copy.walletLabel}: ${detail}`);
      return;
    }
    setWallet(data ? (data as unknown as WalletRow) : { provider_id: providerId, credit_balance_cents: 0 });
  }, [providerId, copy.walletLabel]);

  const loadLeads = useCallback(async () => {
    try {
      setLeads(await listPublicLeads({ limit: 20 }));
    } catch (caught) {
      const detail =
        caught instanceof LeadsQueryError
          ? `code=${caught.code ?? "none"} message=${caught.rawMessage ?? "none"}`
          : caught instanceof Error
            ? caught.message
            : String(caught);
      console.error("[pro-leads-panel] leads_public:", detail);
      setLoadError(`${copy.leadsLoadError} (${detail})`);
    }
  }, [copy.leadsLoadError]);

  useEffect(() => {
    let cancelled = false;
    async function loadAll() {
      await Promise.all([loadWallet(), loadLeads()]);
      if (!cancelled) setLoading(false);
    }
    void loadAll();
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadWallet, loadLeads]);

  async function handleUnlock(lead: LeadPublicRow) {
    setBusyId(lead.id);
    setNotice(null);
    try {
      const outcome: UnlockOutcome = await unlockLead(lead.id);
      if (outcome.ok) {
        setNotice({ tone: "success", text: outcome.alreadyUnlocked ? copy.unlockAlreadyOpen : copy.unlockSuccess });
        await Promise.all([loadWallet(), loadLeads()]);
      } else {
        setNotice({ tone: "warning", text: copy.unlockCodes[outcome.code] });
      }
    } finally {
      setBusyId(null);
    }
  }

  if (!providerId) {
    return <p className="text-sm text-slate-500">{copy.loginToView}</p>;
  }

  const visibleWallet = UUID_RE.test(providerId) && wallet?.provider_id === providerId ? wallet : null;

  return (
    <section aria-labelledby="pro-leads-title" className="space-y-4 rounded-3xl border border-violet-100 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="pro-leads-title" className="text-lg font-bold text-slate-900">{copy.leadsTitle}</h2>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-900">
          {copy.walletLabel}: {visibleWallet ? formatCredits(visibleWallet.credit_balance_cents) : "—"}
        </div>
      </div>
      {notice && (
        <p role={notice.tone === "warning" ? "alert" : "status"} className={`rounded-xl border p-3 text-sm ${notice.tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
          {notice.text}
        </p>
      )}
      {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
      {loading ? (
        <p className="text-sm text-slate-500">{copy.leadsLoading}</p>
      ) : leads.length === 0 ? (
        <p className="text-sm text-slate-500">{copy.leadsEmpty}</p>
      ) : (
        <ul className="space-y-3">
          {leads.map((lead) => {
            const badge = earlyAccessLabel(lead.gold_only_until, now, copy.earlyAccess);
            return (
              <li key={lead.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 p-4">
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-slate-900">{categoryLabel(lead)}</p>
                  <p className="text-xs text-slate-500">
                    {copy.zipPrefix} {lead.zip_code}
                  </p>
                  {badge && <span className="inline-block rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">{badge}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => void handleUnlock(lead)}
                  disabled={busyId === lead.id}
                  className="rounded-full bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  {busyId === lead.id
                    ? copy.unlocking
                    : lead.base_lead_fee_cents && lead.base_lead_fee_cents > 0
                      ? `${copy.unlock} — ${formatCredits(lead.base_lead_fee_cents)}`
                      : copy.unlock}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
