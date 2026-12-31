// routes/products.js — Product & Menu Management (feature 4)
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, tryDelete } = require('../middleware/auth');
const router = express.Router();

// ---- Categories ----
router.get('/categories', authRequired, (req, res) => {
  res.json(db.prepare('SELECT * FROM categories ORDER BY sort_order, name').all());
});
router.post('/categories', authRequired, allowRoles('admin'), (req, res) => {
  const { name, sort_order } = req.body;
  const info = db.prepare('INSERT INTO categories (name, sort_order) VALUES (?, ?)').run(name, sort_order || 0);
  res.json({ id: info.lastInsertRowid });
});
router.put('/categories/:id', authRequired, allowRoles('admin'), (req, res) => {
  const { name, sort_order } = req.body;
  db.prepare('UPDATE categories SET name = ?, sort_order = ? WHERE id = ?').run(name, sort_order || 0, req.params.id);
  res.json({ ok: true });
});
router.delete('/categories/:id', authRequired, allowRoles('admin'), (req, res) => {
  tryDelete(res, () => db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id),
    'This category still has products assigned to it. Move or delete those products first, or just rename the category instead.');
});

// ---- Products (with variants & addons attached) ----
router.get('/products', authRequired, (req, res) => {
  const products = db.prepare(
    `SELECT p.*, c.name AS category_name FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     ORDER BY p.name`
  ).all();
  const variantStmt = db.prepare('SELECT * FROM variants WHERE product_id = ?');
  const addonStmt = db.prepare(
    `SELECT a.* FROM addons a JOIN product_addons pa ON pa.addon_id = a.id WHERE pa.product_id = ?`
  );
  const recipeStmt = db.prepare('SELECT id, is_locked FROM recipes WHERE product_id = ? AND variant_id IS NULL');
  for (const p of products) {
    p.variants = variantStmt.all(p.id);
    p.addons = addonStmt.all(p.id);
    const recipe = recipeStmt.get(p.id);
    p.has_recipe = !!recipe;
    p.recipe_locked = recipe ? !!recipe.is_locked : false;
  }
  res.json(products);
});

router.post('/products', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, category_id, price, cost, image_url } = req.body;
  if (!name || price == null) return res.status(400).json({ error: 'Name and price are required' });
  const info = db.prepare(
    'INSERT INTO products (name, category_id, price, cost, image_url) VALUES (?, ?, ?, ?, ?)'
  ).run(name, category_id || null, price, cost || 0, image_url || null);
  res.json({ id: info.lastInsertRowid });
});

router.put('/products/:id', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, category_id, price, cost, image_url, is_active } = req.body;
  db.prepare(
    `UPDATE products SET name=?, category_id=?, price=?, cost=?, image_url=?, is_active=? WHERE id=?`
  ).run(name, category_id || null, price, cost || 0, image_url || null, is_active ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

router.delete('/products/:id', authRequired, allowRoles('admin'), (req, res) => {
  tryDelete(res, () => db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id),
    'This product has past orders/sales history and can\'t be deleted, since that would corrupt historical invoices and reports. Untick "Active" on the product instead to hide it from the POS while keeping its history intact.');
});

// ---- Variants ----
router.post('/products/:id/variants', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, price_diff } = req.body;
  const info = db.prepare('INSERT INTO variants (product_id, name, price_diff) VALUES (?, ?, ?)')
    .run(req.params.id, name, price_diff || 0);
  res.json({ id: info.lastInsertRowid });
});
router.delete('/variants/:id', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  db.prepare('DELETE FROM variants WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---- Addons (global pool + attach to product) ----
router.get('/addons', authRequired, (req, res) => res.json(db.prepare('SELECT * FROM addons').all()));
router.post('/addons', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, price } = req.body;
  const info = db.prepare('INSERT INTO addons (name, price) VALUES (?, ?)').run(name, price || 0);
  res.json({ id: info.lastInsertRowid });
});
router.post('/products/:id/addons/:addonId', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  db.prepare('INSERT OR IGNORE INTO product_addons (product_id, addon_id) VALUES (?, ?)')
    .run(req.params.id, req.params.addonId);
  res.json({ ok: true });
});
router.delete('/products/:id/addons/:addonId', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  db.prepare('DELETE FROM product_addons WHERE product_id = ? AND addon_id = ?')
    .run(req.params.id, req.params.addonId);
  res.json({ ok: true });
});

module.exports = router;
