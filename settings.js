// routes/settings.js — Settings: branding, theme, language (features 4, 15)
const express = require('express');
const db = require('../db');
const { authRequired, allowRoles, superAdminOnly } = require('../middleware/auth');
const router = express.Router();

router.get('/settings', authRequired, superAdminOnly, (req, res) => {
  const rows = db.prepare('SELECT * FROM settings').all();
  const obj = {};
  rows.forEach((r) => { obj[r.key] = r.value; });
  res.json(obj);
});

// Public (no auth) — needed so the Login screen can show cafe name/logo/theme before login
router.get('/settings/public', (req, res) => {
  const keys = ['cafe_name', 'cafe_tagline', 'cafe_logo', 'theme', 'language'];
  const rows = db.prepare(`SELECT * FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`).all(...keys);
  const obj = {};
  rows.forEach((r) => { obj[r.key] = r.value; });
  res.json(obj);
});

router.put('/settings', authRequired, superAdminOnly, (req, res) => {
  const entries = Object.entries(req.body || {});
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  const tx = db.transaction(() => entries.forEach(([k, v]) => upsert.run(k, String(v))));
  tx();
  res.json({ ok: true });
});

// Theme/language can be changed by any logged-in user without admin rights (personal preference)
router.put('/settings/preference', authRequired, (req, res) => {
  const { theme, language } = req.body;
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  );
  if (theme) upsert.run('theme', theme);
  if (language) upsert.run('language', language);
  res.json({ ok: true });
});

module.exports = router;
