import type { SupabaseClient } from '@supabase/supabase-js';

export const SERVICE_CATEGORIES = {
  'home-cleaning': 'Home Cleaning',
  hvac: 'AC & HVAC',
  plumbing: 'Plumbing',
  electrical: 'Electrical & EV Charger',
  'handyman-tv': 'Handyman & TV Mounting',
  'junk-yard': 'Junk Removal & Yard Care',
} as const;

export type PlatformSettings = {
  maintenance: boolean;
  announcement: string;
  announcement_enabled: boolean;
  disabled_categories: string[];
  active_zips: string[];
};

const PLATFORM_SETTINGS_CACHE_MS = 30000;
const PLATFORM_SETTINGS_RETRY_MS = 250;
const platformSettingsCache = new WeakMap<SupabaseClient, {
  promise?: Promise<PlatformSettings>;
  value?: PlatformSettings;
  expiresAt: number;
}>();

function isTransientFetchError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const fields: { message?: unknown; details?: unknown; cause?: unknown } = current;
    if ([fields.message, fields.details].some((value) =>
      typeof value === 'string' && /ERR_CONNECTION_CLOSED|failed to fetch|fetch failed|networkerror/i.test(value)
    )) return true;
    current = fields.cause;
  }
  return false;
}

async function requestPlatformSettings(client: SupabaseClient): Promise<PlatformSettings> {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await client.from('platform_settings').select('*').eq('id', 1).retry(false).single();
    } catch (error) {
      if (attempt === 0 && isTransientFetchError(error)) {
        await new Promise((resolve) => setTimeout(resolve, PLATFORM_SETTINGS_RETRY_MS));
        continue;
      }
      throw error;
    }
    const { data, error, status } = response;
    if (error) {
      if (attempt === 0 && (!status || status === 0) && isTransientFetchError(error)) {
        await new Promise((resolve) => setTimeout(resolve, PLATFORM_SETTINGS_RETRY_MS));
        continue;
      }
      throw new Error(error.message);
    }
    if (!data) throw new Error('Platform settings are unavailable.');
    return data as PlatformSettings & { founding_pro_promotion_enabled: boolean };
  }
}

function fetchPlatformSettings(client: SupabaseClient): Promise<PlatformSettings> {
  const cached = platformSettingsCache.get(client);
  if (cached?.value && cached.expiresAt > Date.now()) return Promise.resolve(cached.value);
  if (cached?.promise && !cached.value && cached.expiresAt === 0) return cached.promise;

  const entry: { promise?: Promise<PlatformSettings>; value?: PlatformSettings; expiresAt: number } = { expiresAt: 0 };
  const promise = requestPlatformSettings(client)
    .then((settings) => {
      if (platformSettingsCache.get(client) === entry) {
        entry.value = settings;
        entry.expiresAt = Date.now() + PLATFORM_SETTINGS_CACHE_MS;
      }
      return settings;
    })
    .catch((error: unknown) => {
      if (platformSettingsCache.get(client) === entry) platformSettingsCache.delete(client);
      throw error;
    });
  entry.promise = promise;
  platformSettingsCache.set(client, entry);
  return promise;
}

export function invalidatePlatformSettingsCache(client: SupabaseClient): void {
  platformSettingsCache.delete(client);
}

export async function loadPlatformSettings(client: SupabaseClient): Promise<PlatformSettings> {
  const { maintenance, announcement, announcement_enabled, disabled_categories, active_zips } =
    await fetchPlatformSettings(client);
  return { maintenance, announcement, announcement_enabled, disabled_categories, active_zips };
}

export async function loadFoundingProPromotion(client: SupabaseClient): Promise<boolean> {
  const settings = await fetchPlatformSettings(client) as PlatformSettings & {
    founding_pro_promotion_enabled?: unknown;
  };
  if (typeof settings.founding_pro_promotion_enabled !== 'boolean') {
    invalidatePlatformSettingsCache(client);
    throw new Error('Founding Pro promotion setting is unavailable.');
  }
  return settings.founding_pro_promotion_enabled;
}

export async function saveFoundingProPromotion(client: SupabaseClient, enabled: boolean): Promise<boolean> {
  const { data, error } = await client.from('platform_settings')
    .update({ founding_pro_promotion_enabled: enabled }).eq('id', 1)
    .select('founding_pro_promotion_enabled').maybeSingle();
  if (error || typeof data?.founding_pro_promotion_enabled !== 'boolean') {
    throw new Error(error?.message ?? 'Founding Pro promotion setting could not be saved.');
  }
  invalidatePlatformSettingsCache(client);
  return data.founding_pro_promotion_enabled;
}

export function bookingRestriction(settings: PlatformSettings, category: string, zip: string): string | null {
  if (settings.maintenance) return 'New bookings are paused for maintenance. Please try again later.';
  if (settings.disabled_categories.includes(category)) return 'This service category is currently unavailable.';
  if (settings.active_zips.length > 0 && !settings.active_zips.includes(zip)) {
    return 'This service ZIP code is currently unavailable.';
  }
  return null;
}
