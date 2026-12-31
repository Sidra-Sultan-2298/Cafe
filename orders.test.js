// tests/orders.test.js — the core POS loop: order -> KOT (stock deduction)
// -> payment -> void, plus table state and hold/split.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestServer, stopTestServer, api, loginAs } = require('./helpers');

let admin;
before(async () => { await startTestServer(); admin = await loginAs('admin', 'admin123'); });
after(stopTestServer);

test('sending a KOT deducts stock exactly according to the product recipe', async () => {
  const stockBefore = await api('/raw-materials', { headers: admin });
  const coffeeBefore = stockBefore.data.find((r) => r.name === 'Coffee Beans').current_stock;
  const milkBefore = stockBefore.data.find((r) => r.name === 'Milk').current_stock;

  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 2 }) }); // Cappuccino x2 = 36g coffee, 400ml milk
  await api(`/orders/${order.data.id}/kot`, { method: 'POST', headers: admin });

  const stockAfter = await api('/raw-materials', { headers: admin });
  const coffeeAfter = stockAfter.data.find((r) => r.name === 'Coffee Beans').current_stock;
  const milkAfter = stockAfter.data.find((r) => r.name === 'Milk').current_stock;

  assert.equal(coffeeBefore - coffeeAfter, 36, 'coffee deducted should be 18g x 2');
  assert.equal(milkBefore - milkAfter, 400, 'milk deducted should be 200ml x 2');
});

test('completing an order with items still pending auto-sends KOT so stock is never missed', async () => {
  const stockBefore = await api('/raw-materials', { headers: admin });
  const coffeeBefore = stockBefore.data.find((r) => r.name === 'Coffee Beans').current_stock;

  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  const detail = await api(`/orders/${order.data.id}`, { headers: admin });
  await api(`/orders/${order.data.id}/complete`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_mode: 'cash', cash_amount: detail.data.total }) });

  const stockAfter = await api('/raw-materials', { headers: admin });
  const coffeeAfter = stockAfter.data.find((r) => r.name === 'Coffee Beans').current_stock;
  assert.equal(coffeeBefore - coffeeAfter, 18, 'stock should be deducted even though KOT was never explicitly sent before payment');
});

test('discount is applied correctly (flat and percent)', async () => {
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) }); // 450
  const pct = await api(`/orders/${order.data.id}/discount`, { method: 'PUT', headers: admin, body: JSON.stringify({ discount: 10, discount_type: 'percent' }) });
  assert.equal(pct.data.total, 405);

  const flat = await api(`/orders/${order.data.id}/discount`, { method: 'PUT', headers: admin, body: JSON.stringify({ discount: 50, discount_type: 'amount' }) });
  assert.equal(flat.data.total, 400);
});

test('hold and resume: a held order is not counted as active until resumed, and resumed order retains its items', async () => {
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'dine-in' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  await api(`/orders/${order.data.id}/hold`, { method: 'PUT', headers: admin });

  const active = await api('/orders/active', { headers: admin });
  const held = active.data.find((o) => o.id === order.data.id);
  assert.ok(held, 'held order should still appear in the active list with status held');
  assert.equal(held.status, 'held');

  await api(`/orders/${order.data.id}/resume`, { method: 'PUT', headers: admin });
  const detail = await api(`/orders/${order.data.id}`, { headers: admin });
  assert.equal(detail.data.status, 'open');
  assert.equal(detail.data.items.length, 1);
});

test('dine-in order occupies its table, and completing payment frees it again', async () => {
  const tables = await api('/tables', { headers: admin });
  const freeTable = tables.data.find((t) => t.status === 'free');
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'dine-in', table_id: freeTable.id }) });

  const tablesAfterOrder = await api('/tables', { headers: admin });
  assert.equal(tablesAfterOrder.data.find((t) => t.id === freeTable.id).status, 'occupied');

  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  const detail = await api(`/orders/${order.data.id}`, { headers: admin });
  await api(`/orders/${order.data.id}/complete`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_mode: 'cash', cash_amount: detail.data.total }) });

  const tablesAfterPay = await api('/tables', { headers: admin });
  assert.equal(tablesAfterPay.data.find((t) => t.id === freeTable.id).status, 'free');
});

test('an admin can void an order even after it has already been paid, and it disappears from sales totals', async () => {
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  const detail = await api(`/orders/${order.data.id}`, { headers: admin });
  await api(`/orders/${order.data.id}/complete`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_mode: 'cash', cash_amount: detail.data.total }) });

  const today = new Date().toISOString().slice(0, 10);
  const reportBefore = await api(`/reports/daily-sales?date=${today}`, { headers: admin });
  const salesBefore = Number(reportBefore.data.summary.find((s) => s.label === 'Total Sales').value);

  const voidResult = await api(`/orders/${order.data.id}/cancel`, { method: 'PUT', headers: admin, body: JSON.stringify({ reason: 'test void' }) });
  assert.equal(voidResult.status, 200);

  const reportAfter = await api(`/reports/daily-sales?date=${today}`, { headers: admin });
  const salesAfter = Number(reportAfter.data.summary.find((s) => s.label === 'Total Sales').value);
  assert.equal(salesBefore - salesAfter, detail.data.total, 'voided order total should be fully removed from daily sales');
});

test('a locked-order item cannot be deleted from the cart once sent to the kitchen', async () => {
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  const item = await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  await api(`/orders/${order.data.id}/kot`, { method: 'POST', headers: admin });
  const deleteAttempt = await api(`/orders/${order.data.id}/items/${item.data.id}`, { method: 'DELETE', headers: admin });
  assert.equal(deleteAttempt.status, 400);
});

test('the KOT response reflects the post-update item state (sent/deducted), not a stale pre-update snapshot', async () => {
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  const kot = await api(`/orders/${order.data.id}/kot`, { method: 'POST', headers: admin });
  assert.equal(kot.data.items[0].kot_status, 'sent', 'KOT response items should already show kot_status=sent, not pending');
  assert.equal(kot.data.items[0].stock_deducted, 1, 'KOT response items should already show stock_deducted=1');
});
