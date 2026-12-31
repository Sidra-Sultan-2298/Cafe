// routes/golive.js — "Go Live": converts the software from its seeded demo
// state to a clean slate ready for the cafe's real menu, inventory, and
// business data. Admin only. Keeps user accounts and branding settings
// (those are real, not demo) — wipes everything that was sample content.
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, superAdminOnly } = require('../middleware/auth');
const router = express.Router();

// Report what currently exists, so the admin can see what will be wiped
// before confirming (the UI shows this as a checklist).
router.get('/golive/status', authRequired, superAdminOnly, (req, res) => {
  const count = (sql) => db.prepare(sql).get().c;
  res.json({
    products: count('SELECT COUNT(*) c FROM products'),
    categories: count('SELECT COUNT(*) c FROM categories'),
    raw_materials: count('SELECT COUNT(*) c FROM raw_materials'),
    recipes: count('SELECT COUNT(*) c FROM recipes'),
    orders: count('SELECT COUNT(*) c FROM orders'),
    purchases: count('SELECT COUNT(*) c FROM purchases'),
    expenses: count('SELECT COUNT(*) c FROM expenses'),
    day_closes: count('SELECT COUNT(*) c FROM day_closes'),
    stock_transactions: count('SELECT COUNT(*) c FROM stock_transactions'),
    tables: count('SELECT COUNT(*) c FROM floor_tables'),
    customers: count('SELECT COUNT(*) c FROM customers'),
    suppliers: count('SELECT COUNT(*) c FROM suppliers'),
    users: count('SELECT COUNT(*) c FROM users'),
  });
});

// Wipe all sample/demo content: menu, inventory, recipes, tables, and every
// transaction (orders, purchases, expenses, day closes, stock history).
// Deliberately KEEPS: user accounts (so nobody gets locked out) and
// settings/branding (cafe name, logo, theme — that's real configuration,
// not demo content). Customers/suppliers are untouched too since the demo
// never seeded any — anything there is already real data the admin entered.
router.post('/golive/reset', authRequired, superAdminOnly, (req, res) => {
  const { confirm } = req.body;
  if (confirm !== 'RESET') {
    return res.status(400).json({ error: 'Confirmation phrase did not match. Type RESET exactly to proceed.' });
  }

  const tx = db.transaction(() => {
    // Transactional/activity history first (children before parents, though
    // most have ON DELETE CASCADE — being explicit keeps this safe either way).
    db.prepare('DELETE FROM order_splits').run();
    db.prepare('DELETE FROM order_items').run();
    db.prepare('DELETE FROM orders').run();
    db.prepare('DELETE FROM stock_transactions').run();
    db.prepare('DELETE FROM purchase_items').run();
    db.prepare('DELETE FROM purchases').run();
    db.prepare('DELETE FROM expenses').run();
    db.prepare('DELETE FROM day_closes').run();

    // Sample menu & recipe structure
    db.prepare('DELETE FROM recipe_items').run();
    db.prepare('DELETE FROM recipes').run();
    db.prepare('DELETE FROM product_addons').run();
    db.prepare('DELETE FROM variants').run();
    db.prepare('DELETE FROM addons').run();
    db.prepare('DELETE FROM products').run();
    db.prepare('DELETE FROM categories').run();
    db.prepare('DELETE FROM raw_materials').run();

    // Sample floor plan — free/reset rather than delete, since the admin may
    // want to keep the same table count/layout and just rename them
    db.prepare(`UPDATE floor_tables SET status = 'free', merged_with = NULL`).run();

    // Reset the SQLite autoincrement counters so new IDs start clean at 1
    db.prepare(
      `DELETE FROM sqlite_sequence WHERE name IN
       ('products','categories','raw_materials','recipes','recipe_items','orders','order_items',
        'purchases','purchase_items','expenses','day_closes','stock_transactions','variants','addons')`
    ).run();
  });
  tx();

  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
    .run(req.user.id, 'go_live_reset', 'Demo/sample data cleared — system reset to a clean slate for live use');

  res.json({ ok: true, message: 'Demo data cleared. The system is now a clean slate — add your real menu, inventory, and recipes to go live.' });
});

module.exports = router;
