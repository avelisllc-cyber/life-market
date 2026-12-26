// Lead marketplace types.
// TODO (verify against Supabase schema): all column names below are provisional
// and must be checked against the live membership_tiers, provider_wallets,
// credit_transactions, service_categories, leads, lead_unlocks tables and the
// leads_public view before relying on them in production.

export type LeadCategorySlug = 'roof-replacement' | 'exterior-painting' | (string & {});

export type MembershipTierId = 'Bronze' | 'Silver' | 'Gold';

/** Row shape of the leads_public view (public-safe fields only). */
export interface LeadPublic {
  id: string;
  category: LeadCategorySlug;
  zip_code: string;
  title: string | null;
  created_at: string;
  // TODO (verify against Supabase schema): confirm whether these are exposed by leads_public.
  sq_ft?: number | null;
  stories?: number | null;
  material?: string | null;
  photo_urls?: string[] | null;
  details_json?: Record<string, unknown> | null;
  gold_only_until?: string | null;
  status?: string | null;
}

/** Discovery form payload sent to the leads table. */
export interface DiscoveryLeadInput {
  category: LeadCategorySlug;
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
  // TODO (verify against Supabase schema): balance column name and unit (credits vs. cents).
  credit_balance: number;
}

/** Raw result returned by rpc('unlock_lead', { p_lead_id }). */
export interface UnlockLeadRpcRaw {
  // TODO (verify against Supabase schema): the RPC may return either of these shapes.
  success?: boolean;
  ok?: boolean;
  code?: string | null;
  error_code?: string | null;
  message?: string | null;
  lead_id?: string;
  [key: string]: unknown;
}
