import { isValidCommissionRate, type CommissionRates } from '../payout';

let pendingRates: Promise<CommissionRates> | null = null;

export function loadPublicCommissionRates(): Promise<CommissionRates> {
  if (pendingRates) return pendingRates;
  const request = fetch('/api/commission-rates', {
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  }).then(async (response) => {
    if (!response.ok) throw new Error(`Commission rates request failed (${response.status}).`);
    const rates: unknown = await response.json();
    if (!rates || typeof rates !== 'object' ||
        !('Bronze' in rates) || !isValidCommissionRate(rates.Bronze) ||
        !('Silver' in rates) || !isValidCommissionRate(rates.Silver) ||
        !('Gold' in rates) || !isValidCommissionRate(rates.Gold)) {
      throw new Error('Commission rates response is invalid.');
    }
    return { Bronze: rates.Bronze, Silver: rates.Silver, Gold: rates.Gold };
  });
  pendingRates = request;
  void request.then(
    () => { if (pendingRates === request) pendingRates = null; },
    () => { if (pendingRates === request) pendingRates = null; },
  );
  return request;
}
