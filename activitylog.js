// routes/activitylog.js — the audit trail. Every sensitive action in this
// app (login, recipe lock/unlock, order void, day close, go-live reset,
// user creation/role changes, backups/restores) writes to activity_log —
// this is where admin can actually see it, with search and date filtering,
// instead of it just sitting invisibly in the database.
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles } = require('../middleware/auth');
const router = express.Router();

router.get('/activity-log', authRequired, allowRoles('admin'), (req, res) => {
  const { from, to, action, user_id, limit } = req.query;
  let sql = `SELECT al.*, u.name AS user_name, u.username FROM activity_log al
             LEFT JOIN users u ON u.id = al.user_id WHERE 1=1`;
  const params = [];
  if (from) { sql += ' AND date(al.created_at) >= ?'; params.push(from); }
  if (to) { sql += ' AND date(al.created_at) <= ?'; params.push(to); }
  if (action) { sql += ' AND al.action = ?'; params.push(action); }
  if (user_id) { sql += ' AND al.user_id = ?'; params.push(user_id); }
  sql += ' ORDER BY al.created_at DESC LIMIT ?';
  params.push(Number(limit) || 200);
  res.json(db.prepare(sql).all(...params));
});

// Distinct action types present, so the frontend can build a filter dropdown
// without hardcoding a list that goes stale as new action types get added.
router.get('/activity-log/action-types', authRequired, allowRoles('admin'), (req, res) => {
  res.json(db.prepare('SELECT DISTINCT action FROM activity_log ORDER BY action').all().map((r) => r.action));
});

module.exports = router;
