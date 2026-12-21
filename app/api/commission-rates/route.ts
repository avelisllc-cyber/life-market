import { NextResponse } from 'next/server';
import { DEFAULT_COMMISSION_RATES } from '@/lib/payout';
import { getCommissionRates, getCommissionRatesSource } from '@/lib/supabase/commission-rates';

export async function GET() {
  const start = Date.now();
  let rates: typeof DEFAULT_COMMISSION_RATES;
  try {
    rates = await getCommissionRates();
  } catch (error) {
    const elapsed = Date.now() - start;
    console.error(
      '[api/commission-rates] Unexpected error serving commission rates after',
      elapsed,
      'ms:',
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(DEFAULT_COMMISSION_RATES, {
      headers: {
        'Cache-Control': 'no-store',
        'X-Commission-Rates-Source': 'default',
      },
    });
  }

  const elapsed = Date.now() - start;
  const source = getCommissionRatesSource();
  if (source !== 'live') {
    console.warn(
      `[api/commission-rates] Serving commission rates from ${source} fallback (${elapsed}ms).`,
    );
  }

  return NextResponse.json(rates, {
    headers: {
      'Cache-Control': 'no-store',
      'X-Commission-Rates-Source': source,
    },
  });
}
