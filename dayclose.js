// routes/dayclose.js — Day Close / end-of-day cash reconciliation ("close the day")
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles } = require('../middleware/auth');
const router = express.Router();

function expectedTotalsFor(date) {
  const row = db.prepare(
    `SELECT COALESCE(SUM(total),0) AS total_sales, COALESCE(SUM(cash_amount),0) AS cash,
            COALESCE(SUM(card_amount),0) AS card, COUNT(*) AS orders_count
     FROM orders WHERE status = 'completed' AND date(completed_at) = ?`
  ).get(date);
  return row;
}

// GET the status for one date: expected totals + the close record if it already exists
router.get('/day-close/:date', authRequired, (req, res) => {
  const expected = expectedTotalsFor(req.params.date);
  const closed = db.prepare('SELECT dc.*, u.name AS closed_by_name FROM day_closes dc LEFT JOIN users u ON u.id = dc.closed_by WHERE close_date = ?').get(req.params.date);
  res.json({ date: req.params.date, expected, closed: closed || null });
});

// Close a date — records the physically counted cash and the variance against expected
router.post('/day-close', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { date, cash_counted, notes } = req.body;
  if (!date) return res.status(400).json({ error: 'Date is required' });
  const existing = db.prepare('SELECT id FROM day_closes WHERE close_date = ?').get(date);
  if (existing) return res.status(400).json({ error: 'This date has already been closed. Contact admin if it needs correcting.' });

  const expected = expectedTotalsFor(date);
  const variance = (cash_counted || 0) - expected.cash;
  const info = db.prepare(
    `INSERT INTO day_closes (close_date, total_sales, expected_cash, expected_card, cash_counted, variance, orders_count, notes, closed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(date, expected.total_sales, expected.cash, expected.card, cash_counted || 0, variance, expected.orders_count, notes || '', req.user.id);

  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
    .run(req.user.id, 'day_closed', `Day ${date} closed — expected cash ${expected.cash}, counted ${cash_counted}, variance ${variance.toFixed(2)}`);

  res.json({ id: info.lastInsertRowid, ok: true });
});

// History of closed days for a range (for audit / monthly review)
router.get('/day-close', authRequired, (req, res) => {
  const from = req.query.from || new Date().toISOString().slice(0, 8) + '01';
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  const rows = db.prepare(
    `SELECT dc.*, u.name AS closed_by_name FROM day_closes dc LEFT JOIN users u ON u.id = dc.closed_by
     WHERE close_date BETWEEN ? AND ? ORDER BY close_date DESC`
  ).all(from, to);
  res.json(rows);
});

module.exports = router;
