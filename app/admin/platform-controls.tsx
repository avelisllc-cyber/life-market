'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { isValidLosAngelesZip } from '@/lib/lifemarket/la-area';
import { invalidatePlatformSettingsCache, loadFoundingProPromotion, loadPlatformSettings, saveFoundingProPromotion, SERVICE_CATEGORIES, type PlatformSettings } from '@/lib/lifemarket/platform-settings';

export default function PlatformControls({ section }: { section: 'overview' | 'services' | 'promotion' }) {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [promoEnabled, setPromoEnabled] = useState<boolean | null>(null);
  const [zips, setZips] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) {
      const timer = window.setTimeout(() => setNotice('Supabase is not configured.'), 0);
      return () => window.clearTimeout(timer);
    }
    let active = true;
    const loading = section === 'promotion'
      ? loadFoundingProPromotion(client).then((value) => { if (active) setPromoEnabled(value); })
      : loadPlatformSettings(client).then((value) => {
        if (active) { setSettings(value); setZips(value.active_zips.join(', ')); }
      });
    void loading.catch((error: unknown) => {
      if (active) setNotice(`Could not load platform settings: ${error instanceof Error ? error.message : 'Unknown error'}`);
    });
    return () => { active = false; };
  }, [section]);

  async function save() {
    const client = getSupabaseClient();
    if (section === 'promotion') {
      if (!client || promoEnabled === null) { setNotice('Promotion setting is unavailable.'); return; }
      setSaving(true); setNotice('');
      try {
        setPromoEnabled(await saveFoundingProPromotion(client, promoEnabled));
        setNotice('Promotion setting saved.');
      } catch (error) {
        setNotice(`Save failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!client || !settings) { setNotice('Platform settings are unavailable.'); return; }
    const activeZips = [...new Set(zips.split(',').map((zip) => zip.trim()).filter(Boolean))];
    if (section === 'services' && activeZips.some((zip) => !isValidLosAngelesZip(zip))) {
      setNotice('Enter only valid Los Angeles ZIP codes, separated by commas.');
      return;
    }
    if (section === 'overview' && settings.announcement_enabled && !settings.announcement.trim()) {
      setNotice('Enter an announcement before enabling the banner.');
      return;
    }
    setSaving(true); setNotice('');
    const patch = section === 'overview'
      ? { maintenance: settings.maintenance, announcement: settings.announcement.trim(), announcement_enabled: settings.announcement_enabled }
      : { disabled_categories: settings.disabled_categories, active_zips: activeZips };
    const { data, error } = await client.from('platform_settings').update(patch).eq('id', 1).select('id').maybeSingle();
    setSaving(false);
    if (error || !data) { setNotice(`Save failed: ${error?.message ?? 'Settings are not available to this account.'}`); return; }
    invalidatePlatformSettingsCache(client);
    setNotice('Settings saved. Visitor notices refresh within 30 seconds.');
  }

  if (section === 'promotion') {
    return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <h2 className="text-lg font-extrabold">Founding Pro 60-day promotion</h2>
      <p className="mt-1 text-sm text-slate-600">This setting is saved for future use. It does not currently change approvals or checkout commission rates.</p>
      {notice && <p role="status" className="mt-2 text-sm text-amber-800">{notice}</p>}
      {promoEnabled === null ? <p className="mt-2 text-sm text-slate-500">Promotion setting is unavailable until loaded.</p> : <div className="mt-4 space-y-4">
        <label className="flex items-center gap-3 text-sm font-semibold text-slate-800">
          <input type="checkbox" checked={promoEnabled} disabled={saving} onChange={(e) => setPromoEnabled(e.target.checked)} className="h-4 w-4" />
          Enable the Founding Pro 60-day promotion setting
        </label>
        <button type="button" disabled={saving} onClick={() => void save()} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save promotion setting'}</button>
      </div>}
    </section>;
  }

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <h2 className="text-lg font-extrabold">{section === 'overview' ? 'Site controls' : 'Service availability'}</h2>
    {notice && <p role="status" className="mt-2 text-sm text-amber-800">{notice}</p>}
    {!settings ? <p className="mt-2 text-sm text-slate-500">Settings are unavailable until loaded.</p> : <div className="mt-4 space-y-4">
      {section === 'overview' ? <>
        <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" role="switch" checked={settings.maintenance} onChange={(e) => setSettings({ ...settings, maintenance: e.target.checked })} /> Maintenance Mode</label>
        <p className="text-xs text-slate-500">Save to pause new bookings and show a visitor notice. Existing bookings are unaffected.</p>
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <label className="block text-sm font-semibold text-slate-900">Announcement Banner
            <input className="mt-2 block w-full min-w-0 rounded-xl border border-slate-400 bg-white px-3 py-2.5 text-slate-900 placeholder:text-slate-500" placeholder="Enter a site-wide announcement" maxLength={500} value={settings.announcement} onChange={(e) => setSettings({ ...settings, announcement: e.target.value })} />
          </label>
          <label className="flex items-center gap-3 text-sm font-semibold"><input type="checkbox" role="switch" checked={settings.announcement_enabled} onChange={(e) => setSettings({ ...settings, announcement_enabled: e.target.checked })} /> Enable announcement</label>
        </div>
      </> : <>
        <fieldset><legend className="text-sm font-bold">Enabled service categories</legend><div className="mt-2 flex flex-wrap gap-4">
          {Object.entries(SERVICE_CATEGORIES).map(([id, label]) => <label key={id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!settings.disabled_categories.includes(id)} onChange={(e) => setSettings({ ...settings, disabled_categories: e.target.checked ? settings.disabled_categories.filter((item) => item !== id) : [...settings.disabled_categories, id] })} />{label}</label>)}
        </div></fieldset>
        <label className="block text-sm font-semibold">Active Los Angeles ZIP codes<input className="mt-1 w-full rounded-xl border px-3 py-2 max-sm:text-base" value={zips} onChange={(e) => setZips(e.target.value)} placeholder="90012, 90028" /></label>
        <p className="text-xs text-slate-500">Leave blank to allow all supported Los Angeles ZIP codes. Separate ZIP codes with commas.</p>
      </>}
      <button type="button" disabled={saving} onClick={() => void save()} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
    </div>}
  </section>;
}
