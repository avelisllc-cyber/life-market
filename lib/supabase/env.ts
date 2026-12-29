export interface SupabaseEnvironment {
  url: string;
  anonKey: string;
}

export function getSupabaseEnvironment(): SupabaseEnvironment | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ?? '';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ?? '';
  if (!url || !anonKey) return null;

  try {
    const parsedUrl = new URL(url);
    const isSecure = parsedUrl.protocol === 'https:';
    const isLocal = process.env.NODE_ENV !== 'production' && parsedUrl.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname);
    if (!isSecure && !isLocal) return null;
  } catch {
    return null;
  }

  return { url, anonKey };
}
