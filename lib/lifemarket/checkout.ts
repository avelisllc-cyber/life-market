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
