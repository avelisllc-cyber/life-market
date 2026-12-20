export function checkoutConfigState(
  data: unknown,
  responseOk: boolean,
): { mode: 'preview' | 'stripe' | 'error'; error: string; warning: string } {
  const config = data && typeof data === 'object' && !Array.isArray(data)
    ? data as Record<string, unknown> : {};
  if (!responseOk || config.ready !== true || (config.mode !== 'stripe' && config.mode !== 'preview')) {
    return {
      mode: 'error',
      error: typeof config.error === 'string' ? config.error : 'Checkout configuration is unavailable. Reload to try again.',
      warning: '',
    };
  }
  return {
    mode: config.mode,
    error: '',
    warning: typeof config.warning === 'string' ? config.warning : '',
  };
}

export function scheduleCheckoutConfig(
  onResponse: (response: Response, signal: AbortSignal) => Promise<void>,
  onError: (error: unknown) => void,
): () => void {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    void fetch('/api/checkout', { signal: controller.signal })
      .then((response) => onResponse(response, controller.signal))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) onError(error);
      });
  }, 0);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

export async function syncCheckoutSession(
  sessionId: string,
  token: string,
  signal: AbortSignal,
): Promise<'paid' | 'pending'> {
  const response = await fetch('/api/checkout/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ sessionId }),
    signal,
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    throw new Error(body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error : 'Payment verification failed.');
  }
  if (!body || typeof body !== 'object' || !('status' in body) ||
      (body.status !== 'paid' && body.status !== 'pending')) {
    throw new Error('Payment verification returned an invalid response.');
  }
  return body.status;
}

export async function runCheckoutOnce(
  lock: { current: boolean },
  action: () => Promise<boolean>,
): Promise<void> {
  if (lock.current) return;
  lock.current = true;
  let redirecting = false;
  try {
    redirecting = await action();
  } finally {
    if (!redirecting) lock.current = false;
  }
}
