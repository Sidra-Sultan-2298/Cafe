// routes/backup.js — One-click backup/restore (feature 6)
const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const db = require('../db');
const { authRequired, allowRoles, superAdminOnly } = require('../middleware/auth');
const router = express.Router();

const upload = multer({ dest: path.join(db.DATA_DIR, 'tmp') });

// Download a timestamped copy of the live database file
router.get('/backup/download', authRequired, superAdminOnly, (req, res) => {
  db.pragma('wal_checkpoint(FULL)'); // flush WAL into main db file before copying
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `common-grounds-backup-${stamp}.db`;
  db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
    .run(req.user.id, 'backup_downloaded', `Manual backup downloaded: ${filename}`);
  res.download(db.DB_PATH, filename);
});

// Restore: upload a .db file to replace the current database (admin only, requires app restart)
router.post('/backup/restore', authRequired, superAdminOnly, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const dest = db.DB_PATH;
  const backupOfCurrent = `${dest}.before-restore-${Date.now()}.bak`;
  try {
    fs.copyFileSync(dest, backupOfCurrent); // safety net
    fs.copyFileSync(req.file.path, dest);
    fs.unlinkSync(req.file.path);
    // Logged to the SAFETY-COPY db (the one that was just replaced) won't be
    // visible here since we've already switched files — this line writes to
    // whichever database the app reads on its NEXT restart, so the restore
    // event is visible in the restored data's own history too.
    db.prepare('INSERT INTO activity_log (user_id, action, detail) VALUES (?, ?, ?)')
      .run(req.user.id, 'database_restored', `Database restored from uploaded backup. Previous data saved to ${path.basename(backupOfCurrent)}`);
    res.json({ ok: true, message: 'Database restored. Please restart the application for changes to fully take effect.' });
  } catch (e) {
    res.status(500).json({ error: 'Restore failed: ' + e.message });
  }
});

// List automatic scheduled backups (see backup-scheduler.js) so admin can see
// they're actually running, without needing to dig through the filesystem.
router.get('/backup/history', authRequired, superAdminOnly, (req, res) => {
  const backupDir = path.join(db.DATA_DIR, 'auto-backups');
  if (!fs.existsSync(backupDir)) return res.json([]);
  const files = fs.readdirSync(backupDir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => {
      const stat = fs.statSync(path.join(backupDir, f));
      return { filename: f, size: stat.size, created_at: stat.mtime };
    })
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  res.json(files);
});

module.exports = router;
