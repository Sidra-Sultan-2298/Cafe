// routes/tables.js — Table Management / Floor Plan (feature 8)
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, tryDelete } = require('../middleware/auth');
const router = express.Router();

router.get('/tables', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM floor_tables ORDER BY floor, name').all();
  // attach the active order (if any) so the floor plan can show a live total
  const activeOrderStmt = db.prepare(
    `SELECT id, order_no, total, status FROM orders WHERE table_id = ? AND status IN ('open','held') LIMIT 1`
  );
  rows.forEach((t) => { t.active_order = activeOrderStmt.get(t.id) || null; });
  res.json(rows);
});

router.post('/tables', authRequired, allowRoles('admin'), (req, res) => {
  const { name, floor, capacity, pos_x, pos_y } = req.body;
  if (!name) return res.status(400).json({ error: 'Table name is required' });
  const info = db.prepare(
    'INSERT INTO floor_tables (name, floor, capacity, pos_x, pos_y) VALUES (?, ?, ?, ?, ?)'
  ).run(name, floor || 'Main Floor', capacity || 2, pos_x || 0, pos_y || 0);
  res.json({ id: info.lastInsertRowid });
});

router.put('/tables/:id', authRequired, allowRoles('admin'), (req, res) => {
  const { name, floor, capacity, pos_x, pos_y } = req.body;
  db.prepare('UPDATE floor_tables SET name=?, floor=?, capacity=?, pos_x=?, pos_y=? WHERE id=?')
    .run(name, floor, capacity, pos_x, pos_y, req.params.id);
  res.json({ ok: true });
});

router.delete('/tables/:id', authRequired, allowRoles('admin'), (req, res) => {
  tryDelete(res, () => db.prepare('DELETE FROM floor_tables WHERE id = ?').run(req.params.id),
    'This table has order history on file and can\'t be deleted.');
});

// Merge tableB's active order into tableA, mark tableB as merged
router.post('/tables/:idA/merge/:idB', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { idA, idB } = req.params;
  const orderA = db.prepare(`SELECT * FROM orders WHERE table_id = ? AND status IN ('open','held') LIMIT 1`).get(idA);
  const orderB = db.prepare(`SELECT * FROM orders WHERE table_id = ? AND status IN ('open','held') LIMIT 1`).get(idB);
  if (!orderA || !orderB) return res.status(400).json({ error: 'Both tables must have an active order to merge' });

  const tx = db.transaction(() => {
    db.prepare('UPDATE order_items SET order_id = ? WHERE order_id = ?').run(orderA.id, orderB.id);
    db.prepare(`UPDATE orders SET status = 'cancelled', notes = 'Merged into ' || ? WHERE id = ?`).run(orderA.order_no, orderB.id);
    db.prepare(`UPDATE floor_tables SET status = 'merged', merged_with = ? WHERE id = ?`).run(idA, idB);
    // recompute totals for orderA
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderA.id);
    let subtotal = 0;
    items.forEach((it) => {
      const addons = JSON.parse(it.addons_json || '[]');
      subtotal += (it.rate + addons.reduce((s, a) => s + (a.price || 0), 0)) * it.qty;
    });
    db.prepare('UPDATE orders SET subtotal = ?, total = ? - discount WHERE id = ?').run(subtotal, subtotal, orderA.id);
  });
  tx();
  res.json({ ok: true, merged_order_id: orderA.id });
});

router.put('/tables/:id/unmerge', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  db.prepare(`UPDATE floor_tables SET status = 'free', merged_with = NULL WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
