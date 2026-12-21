'use client';

import { useEffect, useState } from 'react';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import {
  DEFAULT_COMMISSION_RATES,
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
      console.warn('Could not load commission rates; using defaults.', error);
      setActiveCommissionRates(DEFAULT_COMMISSION_RATES);
      setStatus('ready');
    });
    return () => {
      active = false;
    };
  }, []);

  return status;
}
