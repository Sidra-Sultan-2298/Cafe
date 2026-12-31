// tests/expenses.test.js — expense entry, and the critical accounting
// behavior: an inventory-linked expense must stock the item AND must NOT
// be double-counted against profit once that stock is later sold.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { startTestServer, stopTestServer, api, loginAs } = require('./helpers');

let admin;
before(async () => { await startTestServer(); admin = await loginAs('admin', 'admin123'); });
after(stopTestServer);

test('a plain expense (rent, salary) works exactly as before — no items, no stock change', async () => {
  const stockBefore = await api('/raw-materials', { headers: admin });
  const r = await api('/expenses', { method: 'POST', headers: admin, body: JSON.stringify({ category: 'Rent', description: 'August rent', amount: 50000 }) });
  assert.equal(r.status, 200);
  const stockAfter = await api('/raw-materials', { headers: admin });
  assert.deepEqual(stockBefore.data.map((x) => x.current_stock), stockAfter.data.map((x) => x.current_stock), 'plain expense should not touch stock at all');
});

test('an inventory-linked expense for an EXISTING item increases stock by exactly the quantity billed', async () => {
  const rawMaterials = await api('/raw-materials', { headers: admin });
  const coffee = rawMaterials.data.find((r) => r.name === 'Coffee Beans');
  const stockBefore = coffee.current_stock;

  const r = await api('/expenses', {
    method: 'POST', headers: admin,
    body: JSON.stringify({ category: 'Kitchen', description: 'Coffee bean restock', items: [{ raw_material_id: coffee.id, qty: 1000, cost_per_unit: 2.5 }] }),
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.message.includes('1 item'), true);

  const stockAfter = await api('/raw-materials', { headers: admin });
  const coffeeAfter = stockAfter.data.find((x) => x.id === coffee.id);
  assert.equal(coffeeAfter.current_stock - stockBefore, 1000);

  const expenses = await api('/expenses', { headers: admin });
  const created = expenses.data.find((e) => e.items?.some((it) => it.raw_material_id === coffee.id && it.qty === 1000));
  assert.ok(created, 'expense with the item should be listed');
  assert.equal(created.amount, 2500, 'amount should be auto-calculated as qty * cost_per_unit (1000 * 2.5)');
});

test('an inventory-linked expense for a BRAND NEW item creates the raw material and stocks it', async () => {
  const r = await api('/expenses', {
    method: 'POST', headers: admin,
    body: JSON.stringify({ category: 'Bakery', description: 'New flour supplier', items: [{ new_material_name: 'Almond Flour', new_material_unit: 'kg', qty: 10, cost_per_unit: 15 }] }),
  });
  assert.equal(r.status, 200);

  const rawMaterials = await api('/raw-materials', { headers: admin });
  const created = rawMaterials.data.find((x) => x.name === 'Almond Flour');
  assert.ok(created, 'new raw material should have been created');
  assert.equal(created.current_stock, 10);
  assert.equal(created.unit, 'kg');
});

test('an expense can bill multiple items on one bill, and stock every one of them correctly', async () => {
  const rawMaterials = await api('/raw-materials', { headers: admin });
  const milk = rawMaterials.data.find((r) => r.name === 'Milk');
  const sugar = rawMaterials.data.find((r) => r.name === 'Sugar');
  const milkBefore = milk.current_stock;
  const sugarBefore = sugar.current_stock;

  const r = await api('/expenses', {
    method: 'POST', headers: admin,
    body: JSON.stringify({
      category: 'Kitchen', description: 'Weekly grocery run',
      items: [
        { raw_material_id: milk.id, qty: 2000, cost_per_unit: 0.15 },
        { raw_material_id: sugar.id, qty: 500, cost_per_unit: 0.2 },
      ],
    }),
  });
  assert.equal(r.status, 200);

  const stockAfter = await api('/raw-materials', { headers: admin });
  assert.equal(stockAfter.data.find((x) => x.id === milk.id).current_stock - milkBefore, 2000);
  assert.equal(stockAfter.data.find((x) => x.id === sugar.id).current_stock - sugarBefore, 500);

  const expenses = await api('/expenses', { headers: admin });
  const bill = expenses.data.find((e) => e.description === 'Weekly grocery run');
  assert.equal(bill.amount, 2000 * 0.15 + 500 * 0.2, 'bill total should be the sum of both items');
  assert.equal(bill.items.length, 2);
});

test('CRITICAL: an inventory-linked expense is excluded from the profit report Total Expenses (no double-counting with COGS)', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 8) + '01';

  const beforeProfit = await api(`/reports/profit?from=${month}&to=${today}`, { headers: admin });
  const expensesBefore = Number(beforeProfit.data.rows.find((r) => r.label === 'Total Expenses').value);

  // a plain expense SHOULD show up in Total Expenses
  await api('/expenses', { method: 'POST', headers: admin, body: JSON.stringify({ category: 'Rent', amount: 1000 }) });
  const afterPlain = await api(`/reports/profit?from=${month}&to=${today}`, { headers: admin });
  const expensesAfterPlain = Number(afterPlain.data.rows.find((r) => r.label === 'Total Expenses').value);
  assert.equal(expensesAfterPlain - expensesBefore, 1000, 'a plain expense should increase Total Expenses');

  // an inventory-linked expense should NOT change Total Expenses at all
  const rawMaterials = await api('/raw-materials', { headers: admin });
  const rm = rawMaterials.data[0];
  await api('/expenses', { method: 'POST', headers: admin, body: JSON.stringify({ category: 'Kitchen', items: [{ raw_material_id: rm.id, qty: 100, cost_per_unit: 5 }] }) }); // 500 worth
  const afterInventory = await api(`/reports/profit?from=${month}&to=${today}`, { headers: admin });
  const expensesAfterInventory = Number(afterInventory.data.rows.find((r) => r.label === 'Total Expenses').value);
  assert.equal(expensesAfterInventory, expensesAfterPlain, 'an inventory-linked expense (500 worth) must NOT increase Total Expenses — it will be captured as COGS when the item is actually sold');

  // but it DOES show up in the plain Expense Report (spend visibility)
  const expenseReport = await api(`/reports/expenses?from=${month}&to=${today}`, { headers: admin });
  const totalInExpenseReport = Number(expenseReport.data.summary.find((s) => s.label === 'Total Expenses').value);
  assert.ok(totalInExpenseReport >= expensesAfterInventory + 500, 'the plain Expense Report SHOULD include inventory-linked expenses for bill-tracking visibility');
});

test('deleting an inventory-linked expense does not silently pretend to reverse the stock — it returns a note explaining that', async () => {
  const rawMaterials = await api('/raw-materials', { headers: admin });
  const rm = rawMaterials.data[0];
  const created = await api('/expenses', { method: 'POST', headers: admin, body: JSON.stringify({ category: 'Kitchen', items: [{ raw_material_id: rm.id, qty: 50, cost_per_unit: 3 }] }) });
  const expenses = await api('/expenses', { headers: admin });
  const expenseRecord = expenses.data.find((e) => e.id === created.data.id);

  const stockBeforeDelete = (await api('/raw-materials', { headers: admin })).data.find((x) => x.id === rm.id).current_stock;
  const del = await api(`/expenses/${expenseRecord.id}`, { method: 'DELETE', headers: admin });
  assert.equal(del.status, 200);
  assert.ok(del.data.note && del.data.note.includes('NOT'), 'deleting an inventory-linked expense should explain that stock was not auto-reversed');

  const stockAfterDelete = (await api('/raw-materials', { headers: admin })).data.find((x) => x.id === rm.id).current_stock;
  assert.equal(stockBeforeDelete, stockAfterDelete, 'stock should remain unchanged after deleting the expense record');
});
