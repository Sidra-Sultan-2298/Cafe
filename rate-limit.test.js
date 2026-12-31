// tests/rate-limit.test.js — brute-force login protection, isolated in its
// own server instance since it deliberately exhausts the login rate limiter
// and would otherwise interfere with every other test file that logs in.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestServer, stopTestServer, api } = require('./helpers');

before(startTestServer);
after(stopTestServer);

test('brute-force login is rate limited after repeated failures, and cannot be bypassed with the correct password', async () => {
  let sawLimit = false;
  let firstLimitAt = null;
  for (let i = 0; i < 25; i++) {
    const r = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'guess' + i }) });
    if (r.status === 429 && !sawLimit) { sawLimit = true; firstLimitAt = i + 1; }
  }
  assert.equal(sawLimit, true, 'rate limiter never triggered after 25 rapid failed attempts');
  assert.ok(firstLimitAt <= 21, `limiter should trigger at or before the 21st attempt (max=20), triggered at ${firstLimitAt}`);

  const correctWhileLimited = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  assert.equal(correctWhileLimited.status, 429, 'rate limit should still block even the correct password once triggered');
});
