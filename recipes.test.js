// tests/recipes.test.js — recipe creation and lock enforcement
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

test('a new product with no recipe can have one created by a cashier', async () => {
  const newProduct = await api('/products', { method: 'POST', headers: cashier, body: JSON.stringify({ name: 'Test Drink', price: 300 }) });
  const rawMaterials = await api('/raw-materials', { headers: admin });
  const rm = rawMaterials.data[0];
  const created = await api('/recipes', { method: 'POST', headers: cashier, body: JSON.stringify({ product_id: newProduct.data.id, items: [{ raw_material_id: rm.id, qty: 15 }] }) });
  assert.equal(created.status, 200);

  const recipe = await api(`/recipes/product/${newProduct.data.id}`, { headers: cashier });
  assert.equal(recipe.data.items.length, 1);
  assert.equal(recipe.data.items[0].qty, 15);
});

test('once locked, a cashier cannot edit the recipe, but admin still can', async () => {
  const recipes = await api('/recipes', { headers: admin });
  const capRecipe = recipes.data.find((r) => r.product_name === 'Cappuccino');
  assert.ok(capRecipe.is_locked, 'seeded Cappuccino recipe should start locked');

  const rawMaterials = await api('/raw-materials', { headers: admin });
  const cashierAttempt = await api('/recipes', { method: 'POST', headers: cashier, body: JSON.stringify({ product_id: capRecipe.product_id, items: [{ raw_material_id: rawMaterials.data[0].id, qty: 999 }] }) });
  assert.equal(cashierAttempt.status, 403);

  const adminEdit = await api('/recipes', { method: 'POST', headers: admin, body: JSON.stringify({ product_id: capRecipe.product_id, items: [{ raw_material_id: rawMaterials.data[0].id, qty: 20 }] }) });
  assert.equal(adminEdit.status, 200);
});

test('only admin can lock or unlock a recipe', async () => {
  const recipes = await api('/recipes', { headers: admin });
  const latte = recipes.data.find((r) => r.product_name === 'Cafe Latte');
  const cashierLockAttempt = await api(`/recipes/${latte.id}/lock`, { method: 'PUT', headers: cashier, body: JSON.stringify({ locked: true }) });
  assert.equal(cashierLockAttempt.status, 403);

  const adminLock = await api(`/recipes/${latte.id}/lock`, { method: 'PUT', headers: admin, body: JSON.stringify({ locked: true }) });
  assert.equal(adminLock.status, 200);
});
