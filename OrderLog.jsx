// src/pages/OrderLog.jsx — full order history for a date range, with admin void action
// (satisfies "cancel option after order booked" — works on completed/paid orders too, not just open cart orders)
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';
import Receipt from '../components/Receipt';
import { useApp } from '../context';

export default function OrderLog() {
  const { settings, hasPermission } = useApp();
  const canCancel = hasPermission('pos.sale.cancel');
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [orders, setOrders] = useState([]);
  const [viewOrder, setViewOrder] = useState(null);
  const [toast, setToast] = useState('');
  const cur = settings.currency_symbol || 'Rs.';

  const load = useCallback(() => api.get('/orders/log', { params: { from, to } }).then((r) => setOrders(r.data)), [from, to]);
  useEffect(() => { load(); }, [load]);

  const voidOrder = async (o) => {
    const wasCompleted = o.status === 'completed';
    const warning = wasCompleted
      ? `Order ${o.order_no} was already paid (${cur} ${o.total.toFixed(0)}) and completed. Voiding it will remove it from all sales reports. Continue?`
      : `Cancel order ${o.order_no}?`;
    if (!confirm(warning)) return;
    const reason = prompt('Reason (optional, shown in Cancelled Orders report):') || '';
    const { data } = await api.put(`/orders/${o.id}/cancel`, { reason });
    setToast(data.stock_note || `Order ${o.order_no} cancelled`);
    load();
  };

  const openReceipt = async (o) => {
    const { data } = await api.get(`/orders/${o.id}`);
    setViewOrder(data);
  };

  const statusBadge = (s) => {
    if (s === 'completed') return <span className="badge badge-success">Completed</span>;
    if (s === 'cancelled') return <span className="badge badge-danger">Cancelled</span>;
    if (s === 'held') return <span className="badge badge-warning">Held</span>;
    return <span className="badge badge-muted">Open</span>;
  };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Order Log</h1><div className="page-sub">Every order for the selected dates — view, print, or void (admin)</div></div>
      </div>

      <div className="row" style={{ maxWidth: 480, alignItems: 'flex-end', marginBottom: 16 }}>
        <div className="field"><label>From</label><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="field"><label>To</label><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="field" style={{ flex: 'none', display: 'flex', gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={() => { const t = new Date().toISOString().slice(0, 10); setFrom(t); setTo(t); }}>Today</button>
          <button className="btn btn-outline btn-sm" onClick={() => { setFrom(new Date().toISOString().slice(0, 8) + '01'); setTo(new Date().toISOString().slice(0, 10)); }}>This Month</button>
        </div>
      </div>

      <div className="card">
        <table className="data-table">
          <thead><tr><th>Order #</th><th>Time</th><th>Type</th><th>Table</th><th>Items</th><th>Total</th><th>Status</th><th>By</th><th></th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>{o.order_no}</td>
                <td>{new Date(o.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                <td>{o.order_type}</td>
                <td>{o.table_name || '-'}</td>
                <td>{o.item_count}</td>
                <td>{cur} {o.total.toFixed(0)}</td>
                <td>
                  {statusBadge(o.status)}
                  {o.status === 'cancelled' && o.cancelled_by_name && (
                    <div className="page-sub" style={{ fontSize: 11 }}>by {o.cancelled_by_name}{o.cancel_reason ? ` — ${o.cancel_reason}` : ''}</div>
                  )}
                </td>
                <td className="page-sub">{o.created_by_name}</td>
                <td>
                  <button className="btn btn-sm btn-outline" onClick={() => openReceipt(o)}>View</button>{' '}
                  {canCancel && o.status !== 'cancelled' && (
                    <button className="btn btn-sm btn-danger" onClick={() => voidOrder(o)}>Void</button>
                  )}
                </td>
              </tr>
            ))}
            {orders.length === 0 && <tr><td colSpan={9} className="empty-state">No orders in this date range.</td></tr>}
          </tbody>
        </table>
      </div>

      {viewOrder && (
        <Modal title="Order Details" onClose={() => setViewOrder(null)} width={340}>
          <Receipt order={viewOrder} provisional={viewOrder.status !== 'completed'} />
          <div className="modal-actions no-print">
            <button className="btn btn-outline" onClick={() => setViewOrder(null)}>Close</button>
            <button className="btn btn-primary" onClick={() => window.print()}>🖨️ Print</button>
          </div>
        </Modal>
      )}
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}
