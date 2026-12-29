// Lead marketplace types. Column names mirror the live Supabase schema.

export type LeadCategorySlug = 'roof-replacement' | 'exterior-painting';

/** Row shape of the leads_public view (public-safe fields only). */
export interface LeadPublic {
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

/** Discovery form payload sent to the leads table. */
export interface DiscoveryLeadInput {
  category_id: number;
  zip_code: string;
  details_json: {
    sq_ft: number;
    material: string;
    stories: number;
    [key: string]: unknown;
  };
  /** Public URLs of already-uploaded photos. */
  photo_urls: string[];
}

/** Provider credit wallet (provider_wallets). */
export interface ProviderWallet {
  provider_id: string;
  tier_id: number;
  credit_balance_cents: number;
  subscription_status: string;
  current_period_end: string | null;
  updated_at: string;
}

/** Raw result returned by rpc('unlock_lead', { p_lead_id }). */
export interface UnlockLeadRpcRaw {
  success?: boolean;
  ok?: boolean;
  code?: string | null;
  error_code?: string | null;
  message?: string | null;
  lead_id?: string;
  [key: string]: unknown;
}
