// Where money problems are reported.
export const ADMIN_ALERT_EMAIL = 'avelis.llc@gmail.com';

const ADMIN_EMAILS = new Set([ADMIN_ALERT_EMAIL]);

export function isAdminEmail(email: unknown): boolean {
  return typeof email === 'string' && ADMIN_EMAILS.has(email.trim().toLowerCase());
}

export function hasAdminAccess(email: unknown, role: unknown): boolean {
  return role === 'admin' || isAdminEmail(email);
}
