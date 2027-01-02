import assert from 'node:assert/strict';
import test from 'node:test';
import nextConfig from '../next.config.ts';

test('every path is protected without blocking Stripe, Supabase or the camera', async () => {
  const [rule, ...others] = await nextConfig.headers();
  assert.equal(others.length, 0);
  assert.equal(rule.source, '/:path*');
  const headers = Object.fromEntries(rule.headers.map((header) => [header.key, header.value]));
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  // Rules like these would have to list Stripe, Supabase and the Android bridge.
  assert.doesNotMatch(headers['Content-Security-Policy'], /default-src|script-src|connect-src|img-src/);
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.match(headers['Permissions-Policy'], /camera=\(self\)/);
});
