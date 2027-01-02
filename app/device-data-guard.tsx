'use client';

import { useEffect } from 'react';
import { clearAccountData, syncDeviceOwner } from '@/lib/device-data';
import { getSupabaseClient } from '@/lib/supabase/client';

// The cookie @supabase/ssr keeps a sign-in in, possibly split into chunks.
const STORED_SESSION_COOKIE = /(?:^|; )sb-[^=]+-auth-token(?:\.\d+)?=/;

// Removes an account's data from this device when that account is no longer
// signed in. It sits in the root layout so that it runs on every page.
export default function DeviceDataGuard() {
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    let seenUserId: string | null = null;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user.id ?? null;
      const mustReload = syncDeviceOwner(window.localStorage, {
        event,
        userId,
        seenUserId,
        hasStoredSession: STORED_SESSION_COOKIE.test(document.cookie),
      });
      seenUserId = userId ?? seenUserId;
      if (!mustReload) return;
      // Anything still running must not write the old data back.
      window.addEventListener('pagehide', () => clearAccountData(window.localStorage), { once: true });
      if (event === 'SIGNED_OUT') window.location.replace('/');
      else window.location.reload();
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return null;
}
