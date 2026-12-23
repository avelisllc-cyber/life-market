import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredBookingCronSecret } from '@/lib/booking-cron';

function safeEqual(expected: string, supplied: string): boolean {
  if (Buffer.byteLength(expected) !== Buffer.byteLength(supplied)) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}

async function handleCron(request: NextRequest) {
  // Accept either BOOKING_CRON_SECRET (project convention) or CRON_SECRET.
  const expected =
    configuredBookingCronSecret() ??
    (process.env.CRON_SECRET?.trim() && process.env.CRON_SECRET.trim().length >= 32
      ? process.env.CRON_SECRET.trim()
      : null);
  const supplied = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!expected || !supplied || !safeEqual(expected, supplied)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const service = getServiceClient();
  if (!service) {
    return NextResponse.json(
      { error: 'Supabase service is unavailable.' },
      { status: 503 },
    );
  }

  try {
    const { data, error } = await service.rpc('auto_complete_pending_confirmations');
    if (error) {
      console.error('[cron/auto-complete] rpc failed:', error.message);
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 },
      );
    }
    const rows = Array.isArray(data) ? data : [];
    return NextResponse.json({
      ok: true,
      processedCount: rows.length,
      processed: rows,
    });
  } catch (error) {
    console.error('[cron/auto-complete] failed:', error);
    return NextResponse.json(
      { ok: false, error: 'Auto-confirm sweep failed.' },
      { status: 500 },
    );
  }
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}