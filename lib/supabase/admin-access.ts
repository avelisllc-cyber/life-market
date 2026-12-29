const ADMIN_EMAILS = new Set(['avelis.llc@gmail.com']);

export function isAdminEmail(email: unknown): boolean {
  return typeof email === 'string' && ADMIN_EMAILS.has(email.trim().toLowerCase());
}

export function hasAdminAccess(email: unknown, role: unknown): boolean {
  return role === 'admin' || isAdminEmail(email);
}
