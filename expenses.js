// routes/expenses.js — Expense Entry (feature 5), with optional inventory
// line items. When a bill you're logging here is actually kitchen/bakery/
// other supplies (not a plain expense like rent or a utility bill), you can
// attach the items you bought — this both records the spend AND stocks
// those items into Inventory automatically, so you don't have to enter the
// same purchase twice in two different screens.
//
// Accounting note: an inventory-linked expense's amount is EXCLUDED from
// the "Total Expenses" figure in the Sale vs Expense Profit report, because
// that cost is already captured correctly there as Cost of Goods Sold at
// the moment the item is actually used in a sale (see reports.js). Counting
// it both at purchase time AND at sale time would double-count it. It DOES
// still show up in the plain Expense Report below, since that's just a
// spend overview for your own bill-tracking, not a profit calculation.
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles } = require('../middleware/auth');
const router = express.Router();

router.get('/expenses', authRequired, (req, res) => {
  const { from, to } = req.query;
  let sql = 'SELECT e.*, u.name AS created_by_name FROM expenses e LEFT JOIN users u ON u.id = e.created_by WHERE 1=1';
  const params = [];
  if (from) { sql += ' AND e.expense_date >= ?'; params.push(from); }
  if (to) { sql += ' AND e.expense_date <= ?'; params.push(to); }
  sql += ' ORDER BY e.expense_date DESC, e.id DESC';
  const rows = db.prepare(sql).all(...params);

  const itemStmt = db.prepare(
    `SELECT ei.*, rm.name AS material_name, rm.unit FROM expense_items ei
     JOIN raw_materials rm ON rm.id = ei.raw_material_id WHERE ei.expense_id = ?`
  );
  rows.forEach((r) => { r.items = itemStmt.all(r.id); });
  res.json(rows);
});

router.post('/expenses', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { category, description, amount, expense_date, items } = req.body;
  if (!category) return res.status(400).json({ error: 'Category is required' });
  const date = expense_date || new Date().toISOString().slice(0, 10);

  // ---- Inventory-linked expense: this bill is items you bought ----
  if (items && items.length > 0) {
    for (const it of items) {
      if (!it.raw_material_id && !it.new_material_name) return res.status(400).json({ error: 'Each item needs an existing raw material or a new material name' });
      if (!it.qty || it.qty <= 0) return res.status(400).json({ error: 'Each item needs a quantity greater than 0' });
      if (it.cost_per_unit == null || it.cost_per_unit < 0) return res.status(400).json({ error: 'Each item needs a cost per unit' });
    }

    const tx = db.transaction(() => {
      let totalAmount = 0;
      const expenseId = db.prepare(
        'INSERT INTO expenses (category, description, amount, expense_date, created_by) VALUES (?, ?, 0, ?, ?)'
      ).run(category, description || '', date, req.user.id).lastInsertRowid;

      const insItem = db.prepare('INSERT INTO expense_items (expense_id, raw_material_id, qty, cost_per_unit, amount) VALUES (?, ?, ?, ?, ?)');
      const updateStock = db.prepare('UPDATE raw_materials SET current_stock = current_stock + ? WHERE id = ?');
      const logTx = db.prepare(
        `INSERT INTO stock_transactions (raw_material_id, type, qty, ref_type, ref_id, note, created_by) VALUES (?, 'in', ?, 'expense', ?, ?, ?)`
      );

      for (const it of items) {
        let rawMaterialId = it.raw_material_id;
        if (!rawMaterialId) {
          rawMaterialId = db.prepare(
            'INSERT INTO raw_materials (name, unit, opening_stock, current_stock, reorder_level, cost_per_unit) VALUES (?, ?, 0, 0, ?, ?)'
          ).run(it.new_material_name, it.new_material_unit || 'pcs', it.new_material_reorder_level || 0, it.cost_per_unit).lastInsertRowid;
        }
        const itemAmount = it.qty * it.cost_per_unit;
        totalAmount += itemAmount;
        insItem.run(expenseId, rawMaterialId, it.qty, it.cost_per_unit, itemAmount);
        updateStock.run(it.qty, rawMaterialId);
        logTx.run(rawMaterialId, it.qty, expenseId, `Bill/expense #${expenseId}${description ? ': ' + description : ''}`, req.user.id);
      }

      db.prepare('UPDATE expenses SET amount = ? WHERE id = ?').run(totalAmount, expenseId);
      return expenseId;
    });

    const id = tx();
    return res.json({ id, message: 'Expense recorded and stock updated for ' + items.length + ' item(s).' });
  }

  // ---- Plain expense (rent, salary, utility bill, etc.) — unchanged ----
  if (!amount) return res.status(400).json({ error: 'Amount is required' });
  const info = db.prepare(
    'INSERT INTO expenses (category, description, amount, expense_date, created_by) VALUES (?, ?, ?, ?, ?)'
  ).run(category, description || '', amount, date, req.user.id);
  res.json({ id: info.lastInsertRowid });
});

router.put('/expenses/:id', authRequired, allowRoles('admin'), (req, res) => {
  const { category, description, amount, expense_date } = req.body;
  // Editing amount directly is only meaningful for plain expenses — an
  // inventory-linked expense's amount is derived from its items, so editing
  // those goes through Inventory/the items themselves, not this form.
  const existing = db.prepare('SELECT COUNT(*) c FROM expense_items WHERE expense_id = ?').get(req.params.id).c > 0;
  if (existing) {
    db.prepare('UPDATE expenses SET category=?, description=?, expense_date=? WHERE id=?')
      .run(category, description || '', expense_date, req.params.id);
    return res.json({ ok: true, note: 'Amount was not changed — it is derived from this expense\'s items.' });
  }
  db.prepare('UPDATE expenses SET category=?, description=?, amount=?, expense_date=? WHERE id=?')
    .run(category, description || '', amount, expense_date, req.params.id);
  res.json({ ok: true });
});

router.delete('/expenses/:id', authRequired, allowRoles('admin'), (req, res) => {
  const salary = db.prepare('SELECT id FROM salary_payments WHERE expense_id=?').get(req.params.id);
  if (salary) return res.status(400).json({ error: 'Salary expenses are linked to a salary payment and cannot be deleted from Expenses.' });
  const items = db.prepare(
    `SELECT ei.*, rm.name AS material_name FROM expense_items ei JOIN raw_materials rm ON rm.id = ei.raw_material_id WHERE ei.expense_id = ?`
  ).all(req.params.id);
  try {
    db.prepare('DELETE FROM expenses WHERE id = ?').run(req.params.id);
  } catch (e) {
    return res.status(400).json({ error: 'Could not delete this expense.' });
  }
  // Note: stock added by this expense is intentionally NOT auto-reversed —
  // same reasoning as voiding an order after its stock was already
  // deducted: the items may already be in use.
  let note = null;
  if (items.length > 0) {
    note = `Stock added by this expense was NOT automatically reversed: ${items.map((i) => `${i.qty} ${i.material_name}`).join(', ')}. Use Inventory → Stock Entry to correct it manually if needed.`;
    db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)').run(
      req.user.id, 'expense_deleted', `Deleted expense #${req.params.id} which had added stock for: ${items.map((i) => `${i.qty} ${i.material_name}`).join(', ')} — stock was NOT reversed automatically.`
    );
  }
  res.json({ ok: true, note });
});

module.exports = router;
