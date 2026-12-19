import { NextResponse } from 'next/server';
import { getCommissionRates } from '@/lib/supabase/commission-rates';

export async function GET() {
  try {
    const rates = await getCommissionRates();
    return NextResponse.json(rates, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Could not load commission rates:', error);
    return NextResponse.json(
      { error: 'Commission rates are unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
