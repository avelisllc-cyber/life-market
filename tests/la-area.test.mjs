import assert from 'node:assert/strict';
import test from 'node:test';
import { providerMatchesLosAngelesArea } from '../lib/lifemarket/la-area.ts';

test('matches any listed service ZIP without inventing coverage', () => {
  const provider = { zip_code: '90012', zip_codes: ['90012', '90028'] };
  assert.equal(providerMatchesLosAngelesArea(provider, '90028'), true);
  assert.equal(providerMatchesLosAngelesArea(provider, '90020'), false);
  assert.equal(providerMatchesLosAngelesArea(provider, '', ['90028']), true);
  assert.equal(providerMatchesLosAngelesArea(provider, '90012', ['90028']), false);
});

test('falls back to the primary ZIP for legacy Pros and excludes non-LA coverage', () => {
  assert.equal(providerMatchesLosAngelesArea({ zip_code: '90012' }, '90012'), true);
  assert.equal(providerMatchesLosAngelesArea({ zip_code: '90012', zip_codes: [] }, '90012'), true);
  assert.equal(providerMatchesLosAngelesArea({ zip_code: '10001' }, ''), false);
  assert.equal(providerMatchesLosAngelesArea({ zip_code: '10001', zip_codes: ['10001', '90028'] }, '90028'), true);
});
