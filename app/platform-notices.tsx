'use client';

import { useEffect, useState } from 'react';
import { getSupabaseClient } from '@/lib/supabase/client';
import { loadPlatformSettings, type PlatformSettings } from '@/lib/lifemarket/platform-settings';
import { useLanguage } from './language-provider';

export default function PlatformNotices() {
  const { t } = useLanguage();
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    let active = true;
    let failureReported = false;
    const refresh = () => {
      void loadPlatformSettings(client).then((value) => {
        if (active) {
          failureReported = false;
          setSettings(value);
        }
      }).catch((error: unknown) => {
        if (active && !failureReported) {
          failureReported = true;
          console.error('Could not load platform notices:', error);
        }
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  return <>
    {settings?.maintenance && <div role="status" className="bg-amber-100 px-4 py-2 text-center text-sm font-semibold text-amber-950">{t('New bookings are paused for maintenance. Please try again later.')}</div>}
    {settings?.announcement_enabled && settings.announcement && <div className="bg-emerald-800 px-4 py-2 text-center text-sm font-semibold text-white">{settings.announcement}</div>}
  </>;
}
