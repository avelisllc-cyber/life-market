// Parses unlock_lead RPC results. Handles both a jsonb payload with a code field
// and a Postgres exception (error.message / error.code).
// TODO (verify against Supabase schema): confirm which shape unlock_lead uses in production.

export const UNLOCK_ERROR_CODES = [
  'ALREADY_UNLOCKED',
  'EARLY_ACCESS_GOLD_PRO_ONLY',
  'INSUFFICIENT_CREDITS',
  'LEAD_FULL_OR_CLOSED',
] as const;

export type UnlockErrorCode = (typeof UNLOCK_ERROR_CODES)[number];

export type UnlockOutcome =
  | { ok: true; alreadyUnlocked: boolean; leadId?: string }
  | { ok: false; code: UnlockErrorCode | 'UNKNOWN'; message: string };

export const UNLOCK_ERROR_MESSAGES: Record<UnlockErrorCode | 'UNKNOWN', string> = {
  ALREADY_UNLOCKED: 'Bu talebin kilidi zaten açık.',
  EARLY_ACCESS_GOLD_PRO_ONLY: 'Bu talep şu an yalnızca Gold Pro üyeleri için erken erişimde.',
  INSUFFICIENT_CREDITS: 'Kredi bakiyeniz yetersiz. Lütfen kredi yükleyin.',
  LEAD_FULL_OR_CLOSED: 'Bu talep artık dolu veya kapalı.',
  UNKNOWN: 'Talep açılırken beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.',
};

export interface UnlockRpcError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

/** Finds a known unlock code inside an arbitrary string (case-insensitive). */
function findKnownCode(value: unknown): UnlockErrorCode | null {
  if (typeof value !== 'string' || !value) return null;
  const upper = value.toUpperCase();
  return UNLOCK_ERROR_CODES.find((code) => upper.includes(code)) ?? null;
}

function isUnlockErrorCode(value: unknown): value is UnlockErrorCode {
  return typeof value === 'string' && (UNLOCK_ERROR_CODES as readonly string[]).includes(value);
}

function readAlreadyUnlocked(payload: Record<string, unknown>): boolean {
  return payload.already_unlocked === true || payload.code === 'ALREADY_UNLOCKED';
}

/**
 * Converts an rpc('unlock_lead') response into a UI-friendly outcome.
 * Accepts:
 *  - jsonb payloads: { ok|success, code|error_code, message, lead_id }
 *  - Postgres exceptions: error.message / error.code / error.details / error.hint
 */
export function parseUnlockResult(
  data: unknown,
  error: UnlockRpcError | null | undefined,
  leadId?: string,
): UnlockOutcome {
  if (error) {
    // Exception path: the code may be the SQLSTATE, the message, or the hint.
    const code =
      (isUnlockErrorCode(error.code) ? error.code : null) ??
      findKnownCode(error.message) ??
      findKnownCode(error.details) ??
      findKnownCode(error.hint);
    if (code === 'ALREADY_UNLOCKED') return { ok: true, alreadyUnlocked: true, leadId };
    if (code) return { ok: false, code, message: UNLOCK_ERROR_MESSAGES[code] };
    return { ok: false, code: 'UNKNOWN', message: UNLOCK_ERROR_MESSAGES.UNKNOWN };
  }

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const payload = data as Record<string, unknown>;
    const explicitCode = payload.error_code ?? payload.code;
    const code =
      (isUnlockErrorCode(explicitCode) ? explicitCode : null) ??
      findKnownCode(explicitCode) ??
      findKnownCode(payload.message);
    const failed = payload.ok === false || payload.success === false;

    if (code === 'ALREADY_UNLOCKED' && !failed) {
      return { ok: true, alreadyUnlocked: true, leadId: (payload.lead_id as string) ?? leadId };
    }
    if (failed || code) {
      const resolved: UnlockErrorCode | 'UNKNOWN' = code ?? 'UNKNOWN';
      return { ok: false, code: resolved, message: UNLOCK_ERROR_MESSAGES[resolved] };
    }
    return {
      ok: true,
      alreadyUnlocked: readAlreadyUnlocked(payload),
      leadId: (payload.lead_id as string) ?? leadId,
    };
  }

  // Scalar or null payload: treat as success only when the RPC returned no error.
  return { ok: true, alreadyUnlocked: false, leadId };
}
