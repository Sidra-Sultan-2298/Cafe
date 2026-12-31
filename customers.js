// routes/customers.js — Customer Management (feature 10)
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, tryDelete } = require('../middleware/auth');
const router = express.Router();

router.get('/customers', authRequired, (req, res) => {
  const q = req.query.q;
  if (q) {
    return res.json(
      db.prepare('SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY name')
        .all(`%${q}%`, `%${q}%`)
    );
  }
  res.json(db.prepare('SELECT * FROM customers ORDER BY name').all());
});

router.get('/customers/:id', authRequired, (req, res) => {
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id);
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  customer.order_history = db.prepare(
    `SELECT id, order_no, total, status, created_at FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50`
  ).all(req.params.id);
  res.json(customer);
});

router.post('/customers', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, phone } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  try {
    const info = db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(name, phone || null);
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: 'A customer with this phone number already exists' });
  }
});

router.put('/customers/:id', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { name, phone } = req.body;
  db.prepare('UPDATE customers SET name=?, phone=? WHERE id=?').run(name, phone || null, req.params.id);
  res.json({ ok: true });
});

router.delete('/customers/:id', authRequired, allowRoles('admin'), (req, res) => {
  tryDelete(res, () => db.prepare('DELETE FROM customers WHERE id = ?').run(req.params.id),
    'This customer has past orders on file and can\'t be deleted, to keep order history intact.');
});

module.exports = router;
