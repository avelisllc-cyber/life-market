import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnvironment } from '@/lib/supabase/env';
import { sanitizeImageUpload } from '@/lib/lifemarket/image-sanitize';

// Must match MAX_LEAD_PHOTOS in lib/supabase/leads.ts.
const MAX_LEAD_PHOTOS = 10;
const LEAD_PHOTO_BUCKET = 'lead-photos';
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Photo service is unavailable.' }, { status: 503 });
  }

  const { id: leadId } = await ctx.params;
  if (!UUID_PATTERN.test(leadId)) {
    return NextResponse.json({ error: 'Invalid lead ID.' }, { status: 400 });
  }

  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];

  // Resolve the caller: Bearer token first, then the Supabase session cookie.
  const resolveUserId = async (): Promise<string | null> => {
    if (token) {
      const { data, error } = await service.auth.getUser(token);
      if (!error && data.user) return data.user.id;
    }
    const environment = getSupabaseEnvironment();
    if (!environment) return null;
    const cookieStore = await cookies();
    const authClient = createServerClient(environment.url, environment.anonKey, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: () => {
          // Read-only in this route; nothing needs to be written.
        },
      },
    });
    const { data, error } = await authClient.auth.getUser();
    if (!error && data.user) return data.user.id;
    return null;
  };

  const userId = await resolveUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }

  const { data: lead, error: leadError } = await service
    .from('leads')
    .select('id, customer_id, photo_urls')
    .eq('id', leadId)
    .maybeSingle();
  if (leadError) {
    console.error('[leads/photos] lead lookup failed', {
      leadId,
      code: leadError.code,
      message: leadError.message,
      details: leadError.details,
      hint: leadError.hint,
    });
    return NextResponse.json({ error: 'Could not load lead.' }, { status: 500 });
  }
  if (!lead) {
    console.warn('[leads/photos] lead not found', { leadId, userId });
    return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });
  }
  if (lead.customer_id !== userId) {
    return NextResponse.json({ error: 'Only the lead owner can upload photos.' }, { status: 403 });
  }

  let files: File[];
  try {
    const formData = await request.formData();
    files = formData.getAll('photos').filter((entry): entry is File => entry instanceof File);
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  if (files.length === 0) {
    return NextResponse.json({ error: 'No photos provided.' }, { status: 400 });
  }
  const existingCount = Array.isArray(lead.photo_urls) ? lead.photo_urls.length : 0;
  if (existingCount + files.length > MAX_LEAD_PHOTOS) {
    return NextResponse.json({ error: `Up to ${MAX_LEAD_PHOTOS} photos are allowed.` }, { status: 400 });
  }

  const uploadedPaths: string[] = [];
  for (const file of files) {
    const sanitized = await sanitizeImageUpload(file);
    if (!sanitized.ok) {
      if (uploadedPaths.length) await service.storage.from(LEAD_PHOTO_BUCKET).remove(uploadedPaths);
      const message =
        sanitized.code === 'TOO_LARGE'
          ? 'Each photo must be between 1 byte and 10 MB.'
          : sanitized.code === 'UNSUPPORTED_TYPE'
            ? 'Only JPEG, PNG, GIF or WEBP images can be uploaded.'
            : 'The image file is malformed.';
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const path = `${userId}/${leadId}/${globalThis.crypto.randomUUID()}.${sanitized.ext}`;
    const { error: uploadError } = await service.storage
      .from(LEAD_PHOTO_BUCKET)
      .upload(path, sanitized.bytes, { contentType: sanitized.contentType, upsert: false });
    if (uploadError) {
      if (uploadedPaths.length) await service.storage.from(LEAD_PHOTO_BUCKET).remove(uploadedPaths);
      return NextResponse.json({ error: 'Photo upload failed.' }, { status: 500 });
    }
    uploadedPaths.push(path);
  }

  const { error: updateError } = await service
    .from('leads')
    .update({ photo_urls: [...(Array.isArray(lead.photo_urls) ? lead.photo_urls : []), ...uploadedPaths] })
    .eq('id', leadId);
  if (updateError) {
    await service.storage.from(LEAD_PHOTO_BUCKET).remove(uploadedPaths);
    return NextResponse.json({ error: 'Could not save photos to the lead.' }, { status: 500 });
  }

  const signed = await service.storage
    .from(LEAD_PHOTO_BUCKET)
    .createSignedUrls(uploadedPaths, SIGNED_URL_TTL_SECONDS);
  const photos = uploadedPaths.map((path, index) => ({
    path,
    signedUrl: signed.data?.[index]?.signedUrl ?? null,
  }));

  return NextResponse.json({ photos }, { status: 201 });
}
