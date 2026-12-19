'use client';

import { useEffect, useState } from 'react';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import {
  setActiveCommissionRates,
} from '@/lib/payout';
import { loadPublicCommissionRates } from '@/lib/lifemarket/public-commission-rates';

// Loads saved rates so client quotes match the server-side checkout validation.
export function useCommissionRates(): 'loading' | 'ready' | 'error' {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    isSupabaseConfigured ? 'loading' : 'ready',
  );

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let active = true;
    void loadPublicCommissionRates().then((next) => {
      if (!active) return;
      setActiveCommissionRates(next);
      setStatus('ready');
    }).catch((error: unknown) => {
      if (!active) return;
      console.error('Could not load commission rates:', error);
      setStatus('error');
    });
    return () => {
      active = false;
    };
  }, []);

  return status;
}
