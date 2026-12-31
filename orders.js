// routes/orders.js — POS & Sales + KOT (features 1 & 9)
// This is the heart of the system: create order -> add items -> send KOT
// (auto-deducts stock per recipe) -> pay / split / hold -> invoice.
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles } = require('../middleware/auth');
const router = express.Router();

function nextOrderNo() {
  const today = new Date();
  const ymd = today.toISOString().slice(0, 10).replace(/-/g, '');
  const countToday = db.prepare(
    `SELECT COUNT(*) c FROM orders WHERE order_no LIKE ?`
  ).get(`CG-${ymd}-%`).c;
  return `CG-${ymd}-${String(countToday + 1).padStart(4, '0')}`;
}

function recalcOrderTotals(orderId) {
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
  let subtotal = 0;
  for (const it of items) {
    const addons = JSON.parse(it.addons_json || '[]');
    const addonsTotal = addons.reduce((s, a) => s + (a.price || 0), 0);
    subtotal += (it.rate + addonsTotal) * it.qty;
  }
  const order = db.prepare('SELECT discount, discount_type FROM orders WHERE id = ?').get(orderId);
  let discountAmt = 0;
  if (order.discount_type === 'percent') discountAmt = (subtotal * order.discount) / 100;
  else discountAmt = order.discount || 0;
  const total = Math.max(0, subtotal - discountAmt);
  db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, total, orderId);
  return { subtotal, total };
}

// Deduct raw materials for one order item based on its product's locked/unlocked recipe
function deductStockForItem(item, userId) {
  const recipe = db.prepare(
    'SELECT * FROM recipes WHERE product_id = ? AND (variant_id = ? OR variant_id IS NULL) ORDER BY variant_id DESC LIMIT 1'
  ).get(item.product_id, item.variant_id || null);
  if (!recipe) return; // no recipe defined — nothing to deduct (e.g. simple resale item)

  const recipeItems = db.prepare('SELECT * FROM recipe_items WHERE recipe_id = ?').all(recipe.id);
  const updateStock = db.prepare('UPDATE raw_materials SET current_stock = current_stock - ? WHERE id = ?');
  const logTx = db.prepare(
    `INSERT INTO stock_transactions (raw_material_id, type, qty, ref_type, ref_id, note, created_by)
     VALUES (?, 'sale', ?, 'order', ?, ?, ?)`
  );
  for (const ri of recipeItems) {
    const qtyNeeded = ri.qty * item.qty;
    updateStock.run(qtyNeeded, ri.raw_material_id);
    logTx.run(ri.raw_material_id, qtyNeeded, item.order_id, `Sale: ${item.product_name} x${item.qty}`, userId);
  }
}

// ---- Create a new order ----
router.post('/orders', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { table_id, customer_id, order_type } = req.body;
  const order_no = nextOrderNo();
  const info = db.prepare(
    `INSERT INTO orders (order_no, table_id, customer_id, order_type, created_by) VALUES (?, ?, ?, ?, ?)`
  ).run(order_no, table_id || null, customer_id || null, order_type || 'dine-in', req.user.id);
  if (table_id) db.prepare(`UPDATE floor_tables SET status = 'occupied' WHERE id = ?`).run(table_id);
  res.json({ id: info.lastInsertRowid, order_no });
});

// ---- List open/held orders (resume screen) ----
router.get('/orders/active', authRequired, (req, res) => {
  const rows = db.prepare(
    `SELECT o.*, t.name AS table_name, c.name AS customer_name FROM orders o
     LEFT JOIN floor_tables t ON t.id = o.table_id
     LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.status IN ('open','held') ORDER BY o.created_at DESC`
  ).all();
  res.json(rows);
});

// ---- Order Log: individual orders for a date range (any status), with void action available ----
// (must be registered before the /orders/:id route below, or Express will treat "log" as an :id)
router.get('/orders/log', authRequired, (req, res) => {
  const from = req.query.from || new Date().toISOString().slice(0, 10);
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  const rows = db.prepare(
    `SELECT o.*, t.name AS table_name, c.name AS customer_name, u.name AS created_by_name,
            cu.name AS cancelled_by_name,
            (SELECT COUNT(*) FROM order_items WHERE order_id = o.id) AS item_count
     FROM orders o
     LEFT JOIN floor_tables t ON t.id = o.table_id
     LEFT JOIN customers c ON c.id = o.customer_id
     LEFT JOIN users u ON u.id = o.created_by
     LEFT JOIN users cu ON cu.id = o.cancelled_by
     WHERE date(o.created_at) BETWEEN ? AND ?
     ORDER BY o.created_at DESC`
  ).all(from, to);
  res.json(rows);
});

// ---- Get one order (full detail incl items) ----
router.get('/orders/:id', authRequired, (req, res) => {
  const order = db.prepare(
    `SELECT o.*, t.name AS table_name, c.name AS customer_name, c.phone AS customer_phone, u.name as cashier_name
     FROM orders o
     LEFT JOIN floor_tables t ON t.id = o.table_id
     LEFT JOIN customers c ON c.id = o.customer_id
     LEFT JOIN users u ON u.id = o.created_by
     WHERE o.id = ?`
  ).get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id)
    .map((it) => ({ ...it, addons: JSON.parse(it.addons_json || '[]') }));
  res.json(order);
});

// ---- Add item to order (cart) ----
router.post('/orders/:id/items', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { product_id, variant_id, qty, addons, notes } = req.body;
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  let rate = product.price;
  if (variant_id) {
    const v = db.prepare('SELECT * FROM variants WHERE id = ?').get(variant_id);
    if (v) rate += v.price_diff;
  }
  const info = db.prepare(
    `INSERT INTO order_items (order_id, product_id, variant_id, product_name, qty, rate, addons_json, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(req.params.id, product_id, variant_id || null, product.name, qty || 1, rate, JSON.stringify(addons || []), notes || '');
  recalcOrderTotals(req.params.id);
  res.json({ id: info.lastInsertRowid });
});

router.put('/orders/:id/items/:itemId', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { qty, notes } = req.body;
  db.prepare('UPDATE order_items SET qty = ?, notes = ? WHERE id = ?').run(qty, notes || '', req.params.itemId);
  recalcOrderTotals(req.params.id);
  res.json({ ok: true });
});

router.delete('/orders/:id/items/:itemId', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const item = db.prepare('SELECT * FROM order_items WHERE id = ?').get(req.params.itemId);
  if (item && item.stock_deducted) {
    return res.status(400).json({ error: 'Item already sent to kitchen — cannot delete. Ask admin to cancel order instead.' });
  }
  db.prepare('DELETE FROM order_items WHERE id = ?').run(req.params.itemId);
  recalcOrderTotals(req.params.id);
  res.json({ ok: true });
});

// ---- Apply discount ----
router.put('/orders/:id/discount', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { discount, discount_type } = req.body;
  db.prepare('UPDATE orders SET discount = ?, discount_type = ? WHERE id = ?')
    .run(discount || 0, discount_type || 'amount', req.params.id);
  const totals = recalcOrderTotals(req.params.id);
  res.json(totals);
});

// ---- Send to Kitchen/Bar (KOT) — deducts stock per recipe ----
router.post('/orders/:id/kot', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const items = db.prepare(`SELECT * FROM order_items WHERE order_id = ? AND kot_status = 'pending'`).all(req.params.id);
  if (items.length === 0) return res.status(400).json({ error: 'No new items to send' });

  const tx = db.transaction(() => {
    for (const item of items) {
      deductStockForItem(item, req.user.id);
      db.prepare(`UPDATE order_items SET kot_status = 'sent', stock_deducted = 1 WHERE id = ?`).run(item.id);
    }
  });
  tx();
  // Reflect the actual post-update state in the response, not the
  // pre-update snapshot fetched above — matters for anything (like the
  // printable kitchen ticket) that trusts this response's item data.
  const updatedItems = items.map((it) => ({ ...it, kot_status: 'sent', stock_deducted: 1 }));
  const order = db.prepare('SELECT order_no, table_id FROM orders WHERE id = ?').get(req.params.id);
  const table = order.table_id ? db.prepare('SELECT name FROM floor_tables WHERE id = ?').get(order.table_id) : null;
  res.json({ ok: true, order_no: order.order_no, table_name: table ? table.name : null, items: updatedItems });
});

// ---- Kitchen Display: list of active KOT items ----
router.get('/kitchen/queue', authRequired, (req, res) => {
  const rows = db.prepare(
    `SELECT oi.*, o.order_no, o.order_type, t.name AS table_name, o.created_at AS order_time
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     LEFT JOIN floor_tables t ON t.id = o.table_id
     WHERE oi.kot_status IN ('sent','preparing') AND o.status IN ('open','held')
     ORDER BY oi.id ASC`
  ).all();
  res.json(rows);
});

router.put('/kitchen/items/:itemId/status', authRequired, allowRoles('admin', 'cashier', 'kitchen'), (req, res) => {
  const { status } = req.body; // preparing | ready | served
  db.prepare('UPDATE order_items SET kot_status = ? WHERE id = ?').run(status, req.params.itemId);
  res.json({ ok: true });
});

// ---- Hold / Resume ----
router.put('/orders/:id/hold', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  db.prepare(`UPDATE orders SET status = 'held' WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});
router.put('/orders/:id/resume', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  db.prepare(`UPDATE orders SET status = 'open' WHERE id = ?`).run(req.params.id);
  res.json({ ok: true });
});

// ---- Split bill: move selected item ids into a brand-new order ----
router.post('/orders/:id/split', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { item_ids } = req.body;
  if (!item_ids || !item_ids.length) return res.status(400).json({ error: 'No items selected to split' });

  const parent = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  const tx = db.transaction(() => {
    const order_no = nextOrderNo();
    const newOrderId = db.prepare(
      `INSERT INTO orders (order_no, table_id, customer_id, order_type, created_by) VALUES (?, ?, ?, ?, ?)`
    ).run(order_no, parent.table_id, parent.customer_id, parent.order_type, req.user.id).lastInsertRowid;

    const placeholders = item_ids.map(() => '?').join(',');
    db.prepare(`UPDATE order_items SET order_id = ? WHERE id IN (${placeholders})`).run(newOrderId, ...item_ids);

    db.prepare('INSERT INTO order_splits (parent_order_id, split_order_id) VALUES (?, ?)').run(parent.id, newOrderId);
    recalcOrderTotals(parent.id);
    recalcOrderTotals(newOrderId);
    return newOrderId;
  });
  const newOrderId = tx();
  res.json({ new_order_id: newOrderId });
});

// ---- Complete order (payment) — generates the final invoice data ----
router.put('/orders/:id/complete', authRequired, allowRoles('admin', 'cashier'), (req, res) => {
  const { payment_mode, cash_amount, card_amount } = req.body;
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });

  // Auto-send any pending items to kitchen first (stock deduction) so nothing is missed
  const pending = db.prepare(`SELECT * FROM order_items WHERE order_id = ? AND kot_status = 'pending'`).all(order.id);
  const tx = db.transaction(() => {
    for (const item of pending) {
      deductStockForItem(item, req.user.id);
      db.prepare(`UPDATE order_items SET kot_status = 'sent', stock_deducted = 1 WHERE id = ?`).run(item.id);
    }
    db.prepare(
      `UPDATE orders SET status = 'completed', payment_mode = ?, cash_amount = ?, card_amount = ?, completed_at = datetime('now') WHERE id = ?`
    ).run(payment_mode || 'cash', cash_amount || 0, card_amount || 0, order.id);

    if (order.table_id) {
      const stillOpen = db.prepare(
        `SELECT COUNT(*) c FROM orders WHERE table_id = ? AND status IN ('open','held') AND id != ?`
      ).get(order.table_id, order.id).c;
      if (stillOpen === 0) db.prepare(`UPDATE floor_tables SET status = 'free' WHERE id = ?`).run(order.table_id);
    }

    // loyalty points: 1 point per 100 currency spent
    if (order.customer_id) {
      const points = Math.floor(order.total / 100);
      if (points > 0) db.prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?').run(points, order.customer_id);
    }
  });
  tx();
  res.json({ ok: true, order_id: order.id });
});

router.put('/orders/:id/cancel', authRequired, allowRoles('admin'), (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  if (order.status === 'cancelled') return res.status(400).json({ error: 'This order is already cancelled' });

  const { reason } = req.body || {};
  const wasCompleted = order.status === 'completed';
  const anyStockDeducted = db.prepare(
    `SELECT COUNT(*) c FROM order_items WHERE order_id = ? AND stock_deducted = 1`
  ).get(order.id).c > 0;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ?`
    ).run(req.user.id, reason || null, order.id);
    if (order.table_id) {
      const stillOpen = db.prepare(
        `SELECT COUNT(*) c FROM orders WHERE table_id = ? AND status IN ('open','held') AND id != ?`
      ).get(order.table_id, order.id).c;
      if (stillOpen === 0) db.prepare(`UPDATE floor_tables SET status = 'free' WHERE id = ?`).run(order.table_id);
    }
  });
  tx();

  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)').run(
    req.user.id, 'order_cancelled',
    `Order ${order.order_no} ${wasCompleted ? '(already paid - voided)' : 'cancelled'} by admin${reason ? ': ' + reason : ''}`
  );

  const notes = [];
  if (wasCompleted) notes.push(`This order was already paid (${order.total}) and marked completed - it has now been voided and will no longer count toward sales totals or reports.`);
  if (anyStockDeducted) notes.push('Some items in this order had already been sent to the kitchen - their raw materials were already deducted from inventory and are not automatically restored. Use a manual Stock In entry in Inventory if any unused stock should be added back.');

  res.json({ ok: true, stock_note: notes.join(' ') || null });
});

module.exports = router;
