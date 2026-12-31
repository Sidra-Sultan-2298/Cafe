// routes/auth.js
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { authRequired, allowRoles, superAdminOnly, JWT_SECRET, tryDelete } = require('../middleware/auth');
const { getUserPermissions } = require('../permissions');

const router = express.Router();

// POST /api/auth/login
router.post('/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  const roles = user.employee_id ? db.prepare(`SELECT r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? AND r.active=1 ORDER BY r.name`).all(user.employee_id).map(r=>r.name) : [];
  const token = jwt.sign(
    { id: user.id, name: user.name, username: user.username, role: user.role, employee_id: user.employee_id || null, is_super_admin: !!user.is_super_admin },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
  const permissions = [...getUserPermissions({ ...user, role: user.role })];
  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
    .run(user.id, 'login', `${user.username} logged in`);
  res.json({ token, user: { id: user.id, name: user.name, username: user.username, role: user.role, roles, employee_id: user.employee_id || null, is_super_admin: !!user.is_super_admin, permissions } });
});

// GET /api/auth/me
router.get('/me', authRequired, (req, res) => {
  const roles = req.user.employee_id ? db.prepare(`SELECT r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? AND r.active=1 ORDER BY r.name`).all(req.user.employee_id).map(r=>r.name) : [];
  res.json({ ...req.user, roles, permissions: [...(req.permissions || [])] });
});

// Self-service password change — any logged-in user (admin, cashier, or
// kitchen) can set their OWN new password, without needing to know or see
// anyone else's password. Requires the current password for verification.
router.put('/me/password', authRequired, (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password) return res.status(400).json({ error: 'Current and new password are required' });
  if (new_password.length < 4) return res.status(400).json({ error: 'New password must be at least 4 characters' });

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user || !bcrypt.compareSync(current_password, user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(new_password, 8), user.id);
  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
    .run(user.id, 'password_changed', `${user.username} changed their own password`);
  res.json({ ok: true });
});

// ---- User management (admin only) ----
router.get('/users', authRequired, superAdminOnly, (req, res) => {
  const rows = db.prepare('SELECT u.id, u.name, u.username, u.role, u.active, u.employee_id, u.is_super_admin, u.created_at, e.name AS employee_name FROM users u LEFT JOIN employees e ON e.id=u.employee_id').all();
  res.json(rows.map(u => ({ ...u, roles: u.employee_id ? db.prepare(`SELECT r.name FROM employee_roles er JOIN roles r ON r.id=er.role_id WHERE er.employee_id=? AND r.active=1 ORDER BY r.name`).all(u.employee_id).map(r=>r.name) : [] })));
});

router.post('/users', authRequired, superAdminOnly, (req, res) => {
  const { name, username, password, role, employee_id } = req.body;
  if (!name || !username || !password || !role) return res.status(400).json({ error: 'Missing fields' });
  if (role === 'admin') return res.status(400).json({ error: 'Super Admin accounts are protected. Create an employee, assign the Admin role, and link the login to that employee instead.' });
  try {
    const info = db.prepare(
      'INSERT INTO users (name, username, password_hash, role, employee_id, is_super_admin) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(name, username, bcrypt.hashSync(password, 8), role || 'cashier', employee_id || null);
    db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
      .run(req.user.id, 'user_created', `Created login "${username}" (${name}) with role: ${role}`);
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    res.status(400).json({ error: 'Username already exists' });
  }
});

router.put('/users/:id', authRequired, superAdminOnly, (req, res) => {
  const { name, role, active, password, employee_id } = req.body;
  const before = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!before) return res.status(404).json({ error: 'User not found' });
  if (before.is_super_admin && !req.user.is_super_admin) return res.status(403).json({ error: 'Only Super Admin can manage Super Admin accounts' });
  if (before.is_super_admin && active === false) return res.status(400).json({ error: 'Super Admin cannot be disabled' });
  if (role === 'admin' && !before.is_super_admin) return res.status(400).json({ error: 'Only protected Super Admin accounts may use the legacy admin login role.' });
  db.prepare('UPDATE users SET name = ?, role = ?, active = ?, employee_id = ? WHERE id = ?')
    .run(name, role || before.role, active ? 1 : 0, employee_id || null, req.params.id);
  const changes = [];
  if (before && before.role !== role) changes.push(`role: ${before.role} → ${role}`);
  if (before && !!before.active !== !!active) changes.push(`active: ${!!before.active} → ${!!active}`);
  if (before && (before.employee_id || null) !== (employee_id || null)) changes.push(`employee link changed`);
  if (password) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 8), req.params.id);
    changes.push('password reset');
  }
  if (changes.length) {
    db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
      .run(req.user.id, 'user_edited', `Edited login "${before?.username}": ${changes.join(', ')}`);
  }
  res.json({ ok: true });
});

router.delete('/users/:id', authRequired, superAdminOnly, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({error:'User not found'});
  if (target.id === req.user.id || target.is_super_admin) return res.status(400).json({error:'Super Admin accounts cannot be deleted here.'});
  tryDelete(res, () => db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id),
    'This user has created orders/records on file and can\'t be deleted. Untick "Active" instead to disable their login.');
});

module.exports = router;
