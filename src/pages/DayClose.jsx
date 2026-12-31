// src/pages/DayClose.jsx — end-of-day closing / cash reconciliation
import React, { useEffect, useState, useCallback } from 'react';
import api, { openExport } from '../api';
import { Toast } from '../components/Modal';
import { useApp } from '../context';

export default function DayClose() {
  const { settings } = useApp();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState(null);
  const [cashCounted, setCashCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [history, setHistory] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [employeeId, setEmployeeId] = useState('');
  const [toast, setToast] = useState('');
  const cur = settings.currency_symbol || 'Rs.';

  const loadStatus = useCallback(() => api.get(`/day-close/${date}`).then((r) => { setStatus(r.data); setCashCounted(''); setNotes(''); }), [date]);
  const loadHistory = useCallback(() => {
    const from = new Date().toISOString().slice(0, 8) + '01';
    const to = new Date().toISOString().slice(0, 10);
    return api.get('/day-close', { params: { from, to } }).then((r) => setHistory(r.data));
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);
  useEffect(() => { api.get('/hr/employees').then(r => { const active = (r.data || []).filter(e => e.status === 'active'); setEmployees(active); if (!employeeId && active[0]) setEmployeeId(String(active[0].id)); }).catch(() => {}); }, []);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const closeDay = async () => {
    if (cashCounted === '') { setToast('Enter the counted cash amount first'); return; }
    if (!confirm(`Close ${date}? This locks in today's totals and cannot be edited afterward.`)) return;
    try {
      await api.post('/day-close', { date, cash_counted: Number(cashCounted), notes });
      setToast('Day closed successfully');
      loadStatus();
      loadHistory();
    } catch (e) {
      setToast(e.response?.data?.error || 'Could not close the day');
    }
  };

  if (!status) return <div className="page">Loading…</div>;
  const { expected, closed } = status;

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Day Close</h1><div className="page-sub">End-of-day cash reconciliation — close each day once cash is counted</div></div>
        <input className="input" type="date" style={{ width: 180 }} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>

      <div className="grid grid-4" style={{ marginBottom: 20 }}>
        <div className="stat-card"><div className="stat-label">Orders</div><div className="stat-value" style={{ fontSize: 24 }}>{expected.orders_count}</div></div>
        <div className="stat-card"><div className="stat-label">Total Sales</div><div className="stat-value" style={{ fontSize: 24 }}>{cur} {expected.total_sales.toFixed(0)}</div></div>
        <div className="stat-card"><div className="stat-label">Expected Cash</div><div className="stat-value" style={{ fontSize: 24 }}>{cur} {expected.cash.toFixed(0)}</div></div>
        <div className="stat-card"><div className="stat-label">Expected Card</div><div className="stat-value" style={{ fontSize: 24 }}>{cur} {expected.card.toFixed(0)}</div></div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 16 }}><h3 style={{ marginTop: 0 }}>Employee Day Close / Daily Attendance</h3><div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}><div className="field"><label>Employee</label><select className="input" value={employeeId} onChange={e => setEmployeeId(e.target.value)}><option value="">Select employee</option>{employees.map(e => <option key={e.id} value={e.id}>{e.name} {e.employee_code ? `(${e.employee_code})` : ''}</option>)}</select></div><button className="btn btn-outline" disabled={!employeeId} onClick={() => openExport(`/hr/day-close/employee/${employeeId}/${date}/pdf`).catch(e => setToast(e.message || 'Unable to print employee day close'))}>Print Employee Day Close</button></div><div className="page-sub">Prints the selected employee's IN/OUT time, worked hours, regular hours, overtime, status and signatures for this exact date.</div></div>

      {closed ? (
        <div className="card card-pad" style={{ maxWidth: 480 }}>
          <div className="badge badge-success" style={{ marginBottom: 12 }}>✓ Day Closed</div>
          <table className="data-table">
            <tbody>
              <tr><td>Closed By</td><td>{closed.closed_by_name}</td></tr>
              <tr><td>Closed At</td><td>{new Date(closed.closed_at).toLocaleString()}</td></tr>
              <tr><td>Cash Counted</td><td>{cur} {closed.cash_counted.toFixed(0)}</td></tr>
              <tr><td>Expected Cash</td><td>{cur} {closed.expected_cash.toFixed(0)}</td></tr>
              <tr>
                <td>Variance</td>
                <td><span className={'badge ' + (Math.abs(closed.variance) < 0.5 ? 'badge-success' : 'badge-danger')}>
                  {closed.variance >= 0 ? '+' : ''}{cur} {closed.variance.toFixed(0)}
                </span></td>
              </tr>
              {closed.notes && <tr><td>Notes</td><td>{closed.notes}</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card card-pad" style={{ maxWidth: 420 }}>
          <h3 style={{ marginTop: 0 }}>Close This Day</h3>
          <div className="field">
            <label>Cash Counted (physically counted in the drawer)</label>
            <input className="input" type="number" value={cashCounted} onChange={(e) => setCashCounted(e.target.value)} placeholder={`Expected: ${expected.cash.toFixed(0)}`} />
          </div>
          <div className="field"><label>Notes</label><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" /></div>
          {cashCounted !== '' && (
            <div className="page-sub" style={{ marginBottom: 12 }}>
              Variance: <b style={{ color: Math.abs(Number(cashCounted) - expected.cash) < 0.5 ? 'var(--success)' : 'var(--danger)' }}>
                {(Number(cashCounted) - expected.cash).toFixed(0)}
              </b>
            </div>
          )}
          <button className="btn btn-primary" onClick={closeDay}>Close Day</button>
        </div>
      )}

      <h3 style={{ marginTop: 32 }}>This Month's Closings</h3>
      <div className="card">
        <table className="data-table">
          <thead><tr><th>Date</th><th>Sales</th><th>Expected Cash</th><th>Counted</th><th>Variance</th><th>Closed By</th></tr></thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.id}>
                <td>{h.close_date}</td><td>{cur} {h.total_sales.toFixed(0)}</td>
                <td>{cur} {h.expected_cash.toFixed(0)}</td><td>{cur} {h.cash_counted.toFixed(0)}</td>
                <td><span className={'badge ' + (Math.abs(h.variance) < 0.5 ? 'badge-success' : 'badge-danger')}>{h.variance >= 0 ? '+' : ''}{h.variance.toFixed(0)}</span></td>
                <td className="page-sub">{h.closed_by_name}</td>
              </tr>
            ))}
            {history.length === 0 && <tr><td colSpan={6} className="empty-state">No days closed yet this month.</td></tr>}
          </tbody>
        </table>
      </div>
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}
