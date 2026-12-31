// routes/suppliers.js — Supplier Management (feature 11)
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, tryDelete } = require('../middleware/auth');
const router = express.Router();

// ---- Suppliers ----
router.get('/suppliers', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM suppliers ORDER BY name').all();
  const dueStmt = db.prepare('SELECT COALESCE(SUM(due_amount),0) d FROM purchases WHERE supplier_id = ?');
  rows.forEach((s) => { s.total_due = dueStmt.get(s.id).d; });
  res.json(rows);
});

router.post('/suppliers', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, phone, address } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const info = db.prepare('INSERT INTO suppliers (name, phone, address) VALUES (?, ?, ?)').run(name, phone || '', address || '');
  res.json({ id: info.lastInsertRowid });
});

router.put('/suppliers/:id', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, phone, address } = req.body;
  db.prepare('UPDATE suppliers SET name=?, phone=?, address=? WHERE id=?').run(name, phone || '', address || '', req.params.id);
  res.json({ ok: true });
});

router.delete('/suppliers/:id', authRequired, allowRoles('admin'), (req, res) => {
  tryDelete(res, () => db.prepare('DELETE FROM suppliers WHERE id = ?').run(req.params.id),
    'This supplier has purchase history on file and can\'t be deleted, to keep purchase records intact.');
});

// ---- Purchases (also feeds Inventory stock-in automatically) ----
router.get('/purchases', authRequired, (req, res) => {
  const rows = db.prepare(
    `SELECT p.*, s.name AS supplier_name FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.purchase_date DESC`
  ).all();
  const itemStmt = db.prepare(
    `SELECT pi.*, rm.name AS material_name, rm.unit FROM purchase_items pi JOIN raw_materials rm ON rm.id = pi.raw_material_id WHERE pi.purchase_id = ?`
  );
  rows.forEach((p) => { p.items = itemStmt.all(p.id); });
  res.json(rows);
});

router.post('/purchases', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { supplier_id, invoice_no, items, paid_amount } = req.body; // items: [{raw_material_id, qty, rate}]
  if (!items || !items.length) return res.status(400).json({ error: 'At least one item is required' });

  const tx = db.transaction(() => {
    const total = items.reduce((s, it) => s + it.qty * it.rate, 0);
    const paid = paid_amount || 0;
    const due = Math.max(0, total - paid);
    const purchaseId = db.prepare(
      `INSERT INTO purchases (supplier_id, invoice_no, total_amount, paid_amount, due_amount, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(supplier_id || null, invoice_no || '', total, paid, due, req.user.id).lastInsertRowid;

    const insItem = db.prepare('INSERT INTO purchase_items (purchase_id, raw_material_id, qty, rate, amount) VALUES (?, ?, ?, ?, ?)');
    const updateStock = db.prepare('UPDATE raw_materials SET current_stock = current_stock + ? WHERE id = ?');
    const logTx = db.prepare(
      `INSERT INTO stock_transactions (raw_material_id, type, qty, ref_type, ref_id, note, created_by) VALUES (?, 'purchase', ?, 'purchase', ?, ?, ?)`
    );
    for (const it of items) {
      insItem.run(purchaseId, it.raw_material_id, it.qty, it.rate, it.qty * it.rate);
      updateStock.run(it.qty, it.raw_material_id);
      logTx.run(it.raw_material_id, it.qty, purchaseId, `Purchase invoice ${invoice_no || purchaseId}`, req.user.id);
    }
    return purchaseId;
  });
  res.json({ id: tx() });
});

router.put('/purchases/:id/pay', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { amount } = req.body;
  const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(req.params.id);
  if (!purchase) return res.status(404).json({ error: 'Purchase not found' });
  const paid = purchase.paid_amount + amount;
  const due = Math.max(0, purchase.total_amount - paid);
  db.prepare('UPDATE purchases SET paid_amount = ?, due_amount = ? WHERE id = ?').run(paid, due, req.params.id);
  res.json({ ok: true, due_amount: due });
});

module.exports = router;
