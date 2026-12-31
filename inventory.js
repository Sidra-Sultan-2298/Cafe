// routes/inventory.js — Inventory & Stock Management (feature 2)
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, tryDelete } = require('../middleware/auth');
const router = express.Router();

// List raw materials with low-stock flag
router.get('/raw-materials', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM raw_materials ORDER BY name').all();
  rows.forEach((r) => { r.low_stock = r.current_stock <= r.reorder_level; });
  res.json(rows);
});

// Add a new raw material (free product/item addition)
router.post('/raw-materials', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, unit, opening_stock, reorder_level, cost_per_unit } = req.body;
  if (!name || !unit) return res.status(400).json({ error: 'Name and unit are required' });
  const tx = db.transaction(() => {
    const info = db.prepare(
      `INSERT INTO raw_materials (name, unit, opening_stock, current_stock, reorder_level, cost_per_unit)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(name, unit, opening_stock || 0, opening_stock || 0, reorder_level || 0, cost_per_unit || 0);
    if (opening_stock) {
      db.prepare(
        `INSERT INTO stock_transactions (raw_material_id, type, qty, ref_type, note, created_by)
         VALUES (?, 'opening', ?, 'manual', 'Opening stock on creation', ?)`
      ).run(info.lastInsertRowid, opening_stock, req.user.id);
    }
    return info.lastInsertRowid;
  });
  res.json({ id: tx() });
});

router.put('/raw-materials/:id', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, unit, reorder_level, cost_per_unit } = req.body;
  db.prepare('UPDATE raw_materials SET name=?, unit=?, reorder_level=?, cost_per_unit=? WHERE id=?')
    .run(name, unit, reorder_level || 0, cost_per_unit || 0, req.params.id);
  res.json({ ok: true });
});

router.delete('/raw-materials/:id', authRequired, allowRoles('admin'), (req, res) => {
  tryDelete(res, () => db.prepare('DELETE FROM raw_materials WHERE id = ?').run(req.params.id),
    'This raw material is used in a recipe or has stock movement history and can\'t be deleted. Remove it from any recipes first, or leave its stock at 0 instead.');
});

// Manual stock entry: 'in' (purchase/manual), 'out', 'wastage', 'adjustment'
router.post('/raw-materials/:id/stock-entry', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { type, qty, note } = req.body;
  if (!['in', 'out', 'wastage', 'adjustment'].includes(type)) {
    return res.status(400).json({ error: 'Invalid stock entry type' });
  }
  if (!qty || qty <= 0) return res.status(400).json({ error: 'Qty must be positive' });

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO stock_transactions (raw_material_id, type, qty, ref_type, note, created_by)
       VALUES (?, ?, ?, 'manual', ?, ?)`
    ).run(req.params.id, type, qty, note || '', req.user.id);

    const delta = type === 'in' ? qty : -qty;
    db.prepare('UPDATE raw_materials SET current_stock = current_stock + ? WHERE id = ?')
      .run(delta, req.params.id);
  });
  tx();
  res.json({ ok: true, current_stock: db.prepare('SELECT current_stock FROM raw_materials WHERE id=?').get(req.params.id).current_stock });
});

// Stock ledger / movement history for one raw material
router.get('/raw-materials/:id/transactions', authRequired, (req, res) => {
  res.json(
    db.prepare(
      `SELECT st.*, u.name AS user_name FROM stock_transactions st
       LEFT JOIN users u ON u.id = st.created_by
       WHERE st.raw_material_id = ? ORDER BY st.created_at DESC LIMIT 200`
    ).all(req.params.id)
  );
});

// Low stock alert list
router.get('/raw-materials-low-stock', authRequired, (req, res) => {
  res.json(db.prepare('SELECT * FROM raw_materials WHERE current_stock <= reorder_level ORDER BY name').all());
});

module.exports = router;
