// tests/dayclose-golive.test.js — end-of-day cash reconciliation and the
// production go-live reset, both of which are destructive/high-stakes
// enough to deserve explicit coverage.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestServer, stopTestServer, api, loginAs } = require('./helpers');

let admin, cashier;
before(async () => {
  await startTestServer();
  admin = await loginAs('admin', 'admin123');
  cashier = await loginAs('cashier', 'cashier123');
});
after(stopTestServer);

test('day close: variance is calculated correctly, and a date can only be closed once', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const status = await api(`/day-close/${today}`, { headers: admin });
  assert.equal(status.data.closed, null);

  const closeResult = await api('/day-close', { method: 'POST', headers: cashier, body: JSON.stringify({ date: today, cash_counted: status.data.expected.cash - 25, notes: 'short by 25' }) });
  assert.equal(closeResult.status, 200, 'cashier should be able to close the day');

  const statusAfter = await api(`/day-close/${today}`, { headers: admin });
  assert.equal(statusAfter.data.closed.variance, -25);

  const doubleClose = await api('/day-close', { method: 'POST', headers: admin, body: JSON.stringify({ date: today, cash_counted: 0 }) });
  assert.equal(doubleClose.status, 400, 'the same date should not be closeable twice');
});

test('go-live reset: wipes sample menu/orders but keeps users, branding, and real customers', async () => {
  // add something "real" before the reset, to prove it survives
  const realCustomer = await api('/customers', { method: 'POST', headers: admin, body: JSON.stringify({ name: 'Real Customer', phone: '030000000' }) });
  assert.equal(realCustomer.status, 200);

  const cashierBlocked = await api('/golive/reset', { method: 'POST', headers: cashier, body: JSON.stringify({ confirm: 'RESET' }) });
  assert.equal(cashierBlocked.status, 403, 'go-live must be admin only');

  const wrongPhrase = await api('/golive/reset', { method: 'POST', headers: admin, body: JSON.stringify({ confirm: 'not reset' }) });
  assert.equal(wrongPhrase.status, 400, 'wrong confirmation phrase should be rejected');

  const reset = await api('/golive/reset', { method: 'POST', headers: admin, body: JSON.stringify({ confirm: 'RESET' }) });
  assert.equal(reset.status, 200);

  const statusAfter = await api('/golive/status', { headers: admin });
  assert.equal(statusAfter.data.products, 0, 'sample products should be cleared');
  assert.equal(statusAfter.data.recipes, 0, 'sample recipes should be cleared');
  assert.equal(statusAfter.data.orders, 0, 'order history should be cleared');
  assert.equal(statusAfter.data.users, 3, 'user accounts must survive the reset');
  assert.equal(statusAfter.data.customers, 1, 'real customer data must survive the reset');

  // admin can still log in, and can immediately add a real product with a clean ID
  const adminStillWorks = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  assert.equal(adminStillWorks.status, 200);
  const newRealProduct = await api('/products', { method: 'POST', headers: admin, body: JSON.stringify({ name: 'Real Product', price: 500 }) });
  assert.equal(newRealProduct.status, 200);
});
