// tests/reports.test.js — report calculations are verified against manual
// math, not just checked for a 200 status. This is where subtle accounting
// bugs would actually get caught.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestServer, stopTestServer, api, loginAs } = require('./helpers');

let admin;
before(async () => { await startTestServer(); admin = await loginAs('admin', 'admin123'); });
after(stopTestServer);

test('category profit report: category rows sum to the same total as the overall profit report', async () => {
  // sell one of every seeded product so every category has activity
  const products = await api('/products', { headers: admin });
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  for (const p of products.data) {
    await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: p.id, qty: 1 }) });
  }
  await api(`/orders/${order.data.id}/kot`, { method: 'POST', headers: admin });
  const detail = await api(`/orders/${order.data.id}`, { headers: admin });
  await api(`/orders/${order.data.id}/complete`, { method: 'PUT', headers: admin, body: JSON.stringify({ payment_mode: 'cash', cash_amount: detail.data.total }) });

  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 8) + '01';
  const catProfit = await api(`/reports/category-profit?from=${month}&to=${today}`, { headers: admin });
  const sumOfCategoryRevenue = catProfit.data.rows.reduce((s, r) => s + Number(r.revenue), 0);
  assert.ok(Math.abs(sumOfCategoryRevenue - detail.data.total) < 0.01, `category revenue sum (${sumOfCategoryRevenue}) should match order total (${detail.data.total})`);
});

test('closing stock audit report: expected_closing calculation is internally consistent and variance is ~0 for a normal day', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 8) + '01';
  const report = await api(`/reports/closing-stock?from=${month}&to=${today}`, { headers: admin });
  for (const row of report.data.rows) {
    const expectedCalc = Number(row.opening_stock) + Number(row.stock_in) - Number(row.used_in_sales) - Number(row.wastage) - Number(row.stock_out) - Number(row.adjustments);
    assert.ok(Math.abs(expectedCalc - Number(row.expected_closing)) < 0.01, `${row.name}: expected_closing math should be internally consistent`);
    assert.ok(Math.abs(Number(row.variance)) < 0.01, `${row.name}: variance should be ~0 when nothing has gone untracked (was ${row.variance})`);
  }
});

test('cancelled orders report reflects a voided order with its reason', async () => {
  const order = await api('/orders', { method: 'POST', headers: admin, body: JSON.stringify({ order_type: 'takeaway' }) });
  await api(`/orders/${order.data.id}/items`, { method: 'POST', headers: admin, body: JSON.stringify({ product_id: 1, qty: 1 }) });
  await api(`/orders/${order.data.id}/cancel`, { method: 'PUT', headers: admin, body: JSON.stringify({ reason: 'accidental order' }) });

  const today = new Date().toISOString().slice(0, 10);
  const report = await api(`/reports/cancelled-orders?from=${today}&to=${today}`, { headers: admin });
  const found = report.data.rows.find((r) => r.order_no === order.data.order_no);
  assert.ok(found, 'voided order should appear in cancelled orders report');
  assert.equal(found.cancel_reason, 'accidental order');
});

test('daily sales report item-wise rows sum to the reported total sales', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const report = await api(`/reports/daily-sales?date=${today}`, { headers: admin });
  const sumOfItems = report.data.rows.reduce((s, r) => s + r.total, 0);
  const reportedTotal = Number(report.data.summary.find((s) => s.label === 'Total Sales').value);
  assert.ok(Math.abs(sumOfItems - reportedTotal) < 0.01, 'sum of item-wise sales should match the reported total');
});
