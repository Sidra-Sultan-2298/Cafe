// src/pages/Dashboard.jsx
import React, { useEffect, useState } from 'react';
import api from '../api';
import { useApp } from '../context';

export default function Dashboard() {
  const { user, settings } = useApp();
  const [data, setData] = useState(null);

  const load = () => api.get('/dashboard').then((r) => setData(r.data));
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);

  if (!data) return <div className="page">Loading…</div>;
  const cur = settings.currency_symbol || 'Rs.';

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Good day, {user?.name} 👋</h1>
          <div className="page-sub">Here's how {settings.cafe_name} is doing today.</div>
        </div>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 20 }}>
        <div className="stat-card">
          <div className="stat-icon">💰</div>
          <div className="stat-label">Today's Sale</div>
          <div className="stat-value">{cur} {data.today_sales.toFixed(0)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-icon">📈</div>
          <div className="stat-label">Today's Profit</div>
          <div className="stat-value">{cur} {data.today_profit.toFixed(0)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-icon">🧾</div>
          <div className="stat-label">Orders Today</div>
          <div className="stat-value">{data.today_orders}</div>
        </div>
        <div className="stat-card">
          <div className="stat-icon">🍽️</div>
          <div className="stat-label">Occupied Tables</div>
          <div className="stat-value">{data.active_tables}</div>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>⚠️ Low Stock Items</h3>
          {data.low_stock.length === 0 ? (
            <div className="empty-state">All stock levels are healthy ✅</div>
          ) : (
            <table className="data-table">
              <thead><tr><th>Item</th><th>Stock</th><th>Reorder Level</th></tr></thead>
              <tbody>
                {data.low_stock.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td><span className="badge badge-danger">{r.current_stock} {r.unit}</span></td>
                    <td>{r.reorder_level} {r.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>🏆 Top 5 Products Today</h3>
          {data.top_products.length === 0 ? (
            <div className="empty-state">No sales recorded yet today.</div>
          ) : (
            <table className="data-table">
              <thead><tr><th>Item</th><th>Qty Sold</th></tr></thead>
              <tbody>
                {data.top_products.map((p, i) => (
                  <tr key={i}><td>{p.product_name}</td><td>{p.qty}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
