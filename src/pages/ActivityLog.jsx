// src/pages/ActivityLog.jsx — Audit trail: who did what, and when.
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';

const ACTION_LABELS = {
  login: 'Login',
  password_changed: 'Password Changed',
  user_created: 'Login Created',
  user_edited: 'Login Edited',
  recipe_locked: 'Recipe Locked',
  recipe_unlocked: 'Recipe Unlocked',
  order_cancelled: 'Order Cancelled/Voided',
  day_closed: 'Day Closed',
  go_live_reset: 'Go Live — Demo Data Cleared',
  backup_downloaded: 'Backup Downloaded',
  database_restored: 'Database Restored',
};

export default function ActivityLog() {
  const [logs, setLogs] = useState([]);
  const [actionTypes, setActionTypes] = useState([]);
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [actionFilter, setActionFilter] = useState('');

  const load = useCallback(() => {
    const params = { from, to };
    if (actionFilter) params.action = actionFilter;
    return api.get('/activity-log', { params }).then((r) => setLogs(r.data));
  }, [from, to, actionFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get('/activity-log/action-types').then((r) => setActionTypes(r.data)); }, []);

  const actionBadgeClass = (action) => {
    if (['order_cancelled', 'database_restored', 'go_live_reset'].includes(action)) return 'badge-danger';
    if (['recipe_locked', 'user_created', 'user_edited', 'day_closed'].includes(action)) return 'badge-warning';
    if (['backup_downloaded', 'password_changed'].includes(action)) return 'badge-success';
    return 'badge-muted';
  };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Activity Log</h1><div className="page-sub">The audit trail — every sensitive action, who did it, and when</div></div>
      </div>

      <div className="row" style={{ maxWidth: 620, alignItems: 'flex-end', marginBottom: 16 }}>
        <div className="field"><label>From</label><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label>To</label><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field">
          <label>Action Type</label>
          <select className="input" value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
            <option value="">All actions</option>
            {actionTypes.map((a) => <option key={a} value={a}>{ACTION_LABELS[a] || a}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 'none' }}>
          <button className="btn btn-outline btn-sm" onClick={() => { const t = new Date().toISOString().slice(0, 10); setFrom(t); setTo(t); }}>Today</button>
        </div>
      </div>

      <div className="card">
        <table className="data-table">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{new Date(l.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                <td>{l.user_name || '—'}{l.username && <div className="page-sub" style={{ fontSize: 11 }}>@{l.username}</div>}</td>
                <td><span className={'badge ' + actionBadgeClass(l.action)}>{ACTION_LABELS[l.action] || l.action}</span></td>
                <td className="page-sub">{l.detail}</td>
              </tr>
            ))}
            {logs.length === 0 && <tr><td colSpan={4} className="empty-state">No activity recorded in this date range.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
