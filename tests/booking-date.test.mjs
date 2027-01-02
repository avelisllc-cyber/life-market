import assert from 'node:assert/strict';
import test from 'node:test';
import { losAngelesToday } from '../lib/lifemarket/availability.ts';

test('today follows the Los Angeles calendar, not UTC', () => {
  assert.equal(losAngelesToday(new Date('2027-01-02T07:59:59Z')), '2027-01-01');
  assert.equal(losAngelesToday(new Date('2027-01-02T08:00:00Z')), '2027-01-02');
  // Daylight saving time moves the day boundary by one hour.
  assert.equal(losAngelesToday(new Date('2027-07-02T07:00:00Z')), '2027-07-02');
});
