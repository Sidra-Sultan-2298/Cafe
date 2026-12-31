// tests/auth.test.js — login, roles, self-service password change, rate limiting
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestServer, stopTestServer, api, loginAs } = require('./helpers');

before(startTestServer);
after(stopTestServer);

test('admin, cashier, and kitchen can all log in with the seeded default passwords', async () => {
  const admin = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
  const cashier = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'cashier', password: 'cashier123' }) });
  const kitchen = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'kitchen', password: 'kitchen123' }) });
  assert.equal(admin.status, 200);
  assert.equal(cashier.status, 200);
  assert.equal(kitchen.status, 200);
  assert.equal(admin.data.user.role, 'admin');
  assert.equal(cashier.data.user.role, 'cashier');
  assert.equal(kitchen.data.user.role, 'kitchen');
});

test('wrong password is rejected', async () => {
  const r = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'wrong' }) });
  assert.equal(r.status, 401);
});

test('an unauthenticated request to a protected route is rejected', async () => {
  const r = await api('/products', {});
  assert.equal(r.status, 401);
});

test('cashier is blocked from admin-only actions (recipe lock, user creation, go-live)', async () => {
  const cashier = await loginAs('cashier', 'cashier123');
  const lockAttempt = await api('/recipes/1/lock', { method: 'PUT', headers: cashier, body: JSON.stringify({ locked: true }) });
  const userCreate = await api('/auth/users', { method: 'POST', headers: cashier, body: JSON.stringify({ name: 'x', username: 'x', password: 'x', role: 'admin' }) });
  const goLive = await api('/golive/status', { headers: cashier });
  assert.equal(lockAttempt.status, 403);
  assert.equal(userCreate.status, 403);
  assert.equal(goLive.status, 403);
});

test('self-service password change: wrong current password rejected, correct one works and takes effect', async () => {
  const cashier = await loginAs('cashier', 'cashier123');
  const wrong = await api('/auth/me/password', { method: 'PUT', headers: cashier, body: JSON.stringify({ current_password: 'WRONG', new_password: 'validlength123' }) });
  assert.equal(wrong.status, 401);

  const change = await api('/auth/me/password', { method: 'PUT', headers: cashier, body: JSON.stringify({ current_password: 'cashier123', new_password: 'newpass456' }) });
  assert.equal(change.status, 200);

  const oldLogin = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'cashier', password: 'cashier123' }) });
  assert.equal(oldLogin.status, 401);
  const newLogin = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'cashier', password: 'newpass456' }) });
  assert.equal(newLogin.status, 200);
});

test('admin can create a login with any role, and it actually works', async () => {
  const admin = await loginAs('admin', 'admin123');
  const create = await api('/auth/users', { method: 'POST', headers: admin, body: JSON.stringify({ name: 'Test Waiter', username: 'testwaiter', password: 'genpass123', role: 'cashier' }) });
  assert.equal(create.status, 200);
  const login = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username: 'testwaiter', password: 'genpass123' }) });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.role, 'cashier');
});

test('duplicate username is rejected cleanly, not a crash', async () => {
  const admin = await loginAs('admin', 'admin123');
  const dupe = await api('/auth/users', { method: 'POST', headers: admin, body: JSON.stringify({ name: 'Dupe', username: 'admin', password: 'x', role: 'cashier' }) });
  assert.equal(dupe.status, 400);
});

// Brute-force rate-limit behavior is covered in its own isolated test file
// (rate-limit.test.js), since it deliberately exhausts the login limiter and
// would otherwise interfere with every other test in this file that logs in.
