import { getSupabaseClient } from '@/lib/supabase/client';
import type { DiscoveryLeadInput } from '@/lib/lifemarket/lead-types';
import { parseUnlockResult, type UnlockOutcome } from '@/lib/lifemarket/unlock-errors';

// Central column list for leads_public. Never use select('*') on the public view.
// Columns mirror the leads_public view; keep LeadPublicRow in sync with this list.
export const LEAD_PUBLIC_COLUMNS = [
  'id',
  'category_id',
  'zip_code',
  'details_json',
  'photo_urls',
  'unlock_count',
  'base_lead_fee_cents',
  'gold_only_until',
  'status',
  'created_at',
].join(',');

export interface LeadPublicRow {
  id: string;
  category_id: number;
  zip_code: string;
  details_json: Record<string, unknown> | null;
  photo_urls: string[] | null;
  unlock_count: number;
  base_lead_fee_cents?: number | null;
  gold_only_until: string | null;
  status: string;
  created_at: string;
}

export interface ListPublicLeadsOptions {
  categoryId?: number;
  limit?: number;
}

/** Returns a display label: details_json.category text if present, otherwise the numeric category_id. */
export function categoryLabel(lead: LeadPublicRow): string {
  const fromDetails = lead.details_json?.category;
  return typeof fromDetails === 'string' && fromDetails.length > 0 ? fromDetails : `#${lead.category_id}`;
}


/** Error thrown by leads queries; keeps the raw Supabase code and message for display/logging. */
export class LeadsQueryError extends Error {
  readonly code: string | null;
  readonly rawMessage: string | null;

  constructor(detail: string, code: string | null, rawMessage: string | null) {
    super(detail);
    this.name = 'LeadsQueryError';
    this.code = code;
    this.rawMessage = rawMessage;
  }
}

export async function listPublicLeads(options: ListPublicLeadsOptions = {}): Promise<LeadPublicRow[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  let query = supabase
    .from('leads_public')
    .select(LEAD_PUBLIC_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 50);

  if (options.categoryId !== undefined) query = query.eq('category_id', options.categoryId);

  const { data, error } = await query;
  if (error) {
    const detail = formatSupabaseError('leads_public', error);
    console.error('[leads] listPublicLeads failed:', {
      code: error.code ?? null,
      message: error.message ?? null,
      details: error.details ?? null,
      hint: error.hint ?? null,
    });
    console.error(detail);
    throw new LeadsQueryError(detail, error.code ?? null, error.message ?? null);
  }
  return (data ?? []) as unknown as LeadPublicRow[];
}

/** Builds a readable message with the raw Supabase code and message for debugging. */
export function formatSupabaseError(
  source: string,
  error: { code?: string | null; message?: string | null; details?: string | null; hint?: string | null },
): string {
  const parts = [
    `[${source}]`,
    `code=${error.code ?? 'none'}`,
    `message=${error.message ?? 'none'}`,
  ];
  if (error.details) parts.push(`details=${error.details}`);
  if (error.hint) parts.push(`hint=${error.hint}`);
  return parts.join(' ');
}

export type CreateDiscoveryLeadResult =
  | { ok: true; id: string }
  | { ok: false; code: 'NOT_CONFIGURED' | 'LOGIN_REQUIRED' | 'SUBMIT_FAILED' };

/** Submits a discovery form to the leads table. UI maps the failure code to lead-copy. */
export async function createDiscoveryLead(input: DiscoveryLeadInput): Promise<CreateDiscoveryLeadResult> {
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, code: 'NOT_CONFIGURED' };

  const { data: authData } = await supabase.auth.getUser();
  if (!authData.user) return { ok: false, code: 'LOGIN_REQUIRED' };

  const { data, error } = await supabase
    .from('leads')
    .insert({
      category_id: input.category_id,
      zip_code: input.zip_code,
      details_json: input.details_json,
      photo_urls: input.photo_urls,
      customer_id: authData.user.id,
    })
    .select('id')
    .single();

  if (error) {
    console.error(formatSupabaseError('leads', error));
    return { ok: false, code: 'SUBMIT_FAILED' };
  }
  return { ok: true, id: String((data as { id: unknown }).id) };
}

/** Calls the unlock_lead RPC and maps its response to a UI outcome. */
export async function unlockLead(leadId: string): Promise<UnlockOutcome> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return { ok: false, code: 'UNKNOWN' };
  }

  const { data, error } = await supabase.rpc('unlock_lead', { p_lead_id: leadId });
  return parseUnlockResult(data, error, leadId);
}

const MAX_LEAD_PHOTOS = 10;

/**
 * Uploads photos for an existing lead via /api/leads/[id]/photos. The server validates
 * and sanitizes each image, stores it in a private bucket and returns signed URLs.
 * Returns the storage paths (for later re-signing) and the signed URLs (for display).
 */
export async function uploadLeadPhotos(
  leadId: string,
  files: File[],
): Promise<{ path: string; signedUrl: string | null }[]> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured.');
  if (files.length > MAX_LEAD_PHOTOS) throw new Error(`Up to ${MAX_LEAD_PHOTOS} photos are allowed.`);

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error('Sign in to upload photos.');

  const formData = new FormData();
  for (const file of files) formData.append('photos', file);

  const response = await fetch(`/api/leads/${encodeURIComponent(leadId)}/photos`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: formData,
  });
  const payload = (await response.json().catch(() => null)) as
    | { photos?: { path: string; signedUrl: string | null }[]; error?: string }
    | null;
  if (!response.ok || !payload?.photos) {
    throw new Error(payload?.error ?? 'Photo upload failed.');
  }
  return payload.photos;
}
