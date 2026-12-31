// src/pages/KitchenDisplay.jsx
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';

export default function KitchenDisplay() {
  const [items, setItems] = useState([]);

  const load = useCallback(() => api.get('/kitchen/queue').then((r) => setItems(r.data)), []);
  useEffect(() => { load(); const t = setInterval(load, 6000); return () => clearInterval(t); }, [load]);

  const setStatus = async (itemId, status) => {
    await api.put(`/kitchen/items/${itemId}/status`, { status });
    load();
  };

  // group flat items by order_no
  const grouped = items.reduce((acc, it) => {
    (acc[it.order_no] = acc[it.order_no] || { order_no: it.order_no, table_name: it.table_name, order_type: it.order_type, order_time: it.order_time, items: [] }).items.push(it);
    return acc;
  }, {});

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Kitchen Display</h1>
          <div className="page-sub">Live KOT queue — updates automatically</div>
        </div>
        <button className="btn btn-outline" onClick={load}>↻ Refresh</button>
      </div>

      {Object.keys(grouped).length === 0 ? (
        <div className="empty-state">No active orders in the kitchen right now. ☕</div>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {Object.values(grouped).map((o) => (
            <div className="kot-ticket" key={o.order_no}>
              <div className="kot-head">
                <span>#{o.order_no.slice(-4)} {o.table_name ? `· ${o.table_name}` : `· ${o.order_type}`}</span>
                <span>{new Date(o.order_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              {o.items.map((it) => (
                <div key={it.id} className="kot-item">
                  <span>{it.qty} × {it.product_name}{it.notes ? ` (${it.notes})` : ''}</span>
                  {it.kot_status === 'sent' && <button className="btn btn-sm btn-outline" onClick={() => setStatus(it.id, 'preparing')}>Start</button>}
                  {it.kot_status === 'preparing' && <button className="btn btn-sm btn-gold" onClick={() => setStatus(it.id, 'ready')}>Ready</button>}
                  {it.kot_status === 'ready' && <span className="badge badge-success">Ready ✓</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
