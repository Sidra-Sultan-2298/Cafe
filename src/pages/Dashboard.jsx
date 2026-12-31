// src/pages/Dashboard.jsx
import React, { useCallback, useEffect, useState } from 'react';
import api from '../api';
import { useApp } from '../context';

const emptyDashboard = { today_sales: 0, today_profit: 0, today_orders: 0, active_tables: 0, low_stock: [], top_products: [] };
const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const readableError = (value, fallback) => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') return value.message || value.error || fallback;
  return fallback;
};

export default function Dashboard() {
  const { user, settings } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.get('/dashboard');
      const result = response?.data && typeof response.data === 'object' ? response.data : {};
      setData({
        ...emptyDashboard,
        ...result,
        today_sales: number(result.today_sales),
        today_profit: number(result.today_profit),
        today_orders: number(result.today_orders),
        active_tables: number(result.active_tables),
        low_stock: Array.isArray(result.low_stock) ? result.low_stock : [],
        top_products: Array.isArray(result.top_products) ? result.top_products : [],
      });
    } catch (err) {
      setError(readableError(err.response?.data?.error, err.message || 'Dashboard data could not be loaded. Check the API connection.'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const cur = settings.currency_symbol || 'Rs.';
  if (loading && !data) return <div className="page"><h1>Dashboard</h1><div className="card card-pad">Loading dashboard…</div></div>;
  if (error && !data) return (
    <div className="page">
      <div className="page-header"><div><h1>Dashboard</h1><div className="page-sub">Your cafe overview</div></div></div>
      <div className="card card-pad">
        <h3>Dashboard could not be loaded</h3>
        <p className="page-sub">{error}</p>
        <button className="btn btn-primary" onClick={load} disabled={loading}>{loading ? 'Retrying…' : 'Retry'}</button>
      </div>
    </div>
  );

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Good day, {user?.name || 'there'} 👋</h1><div className="page-sub">Here's how {settings.cafe_name || 'your cafe'} is doing today.</div></div>
        <button className="btn btn-outline" onClick={load} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      {error && <div className="card card-pad" style={{ marginBottom: 16 }}><span>{error}</span></div>}
      <div className="grid grid-4" style={{ marginBottom: 20 }}>
        <div className="stat-card"><div className="stat-icon">💰</div><div className="stat-label">Today's Sale</div><div className="stat-value">{cur} {data.today_sales.toFixed(0)}</div></div>
        <div className="stat-card"><div className="stat-icon">📈</div><div className="stat-label">Today's Profit</div><div className="stat-value">{cur} {data.today_profit.toFixed(0)}</div></div>
        <div className="stat-card"><div className="stat-icon">🧾</div><div className="stat-label">Orders Today</div><div className="stat-value">{data.today_orders}</div></div>
        <div className="stat-card"><div className="stat-icon">🍽️</div><div className="stat-label">Occupied Tables</div><div className="stat-value">{data.active_tables}</div></div>
      </div>
      <div className="grid grid-2">
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>⚠️ Low Stock Items</h3>
          {data.low_stock.length === 0 ? <div className="empty-state">All stock levels are healthy ✅</div> : (
            <table className="data-table"><thead><tr><th>Item</th><th>Stock</th><th>Reorder Level</th></tr></thead>
              <tbody>{data.low_stock.map((r, i) => <tr key={r.id ?? i}><td>{r.name || 'Unnamed item'}</td><td><span className="badge badge-danger">{r.current_stock ?? 0} {r.unit || ''}</span></td><td>{r.reorder_level ?? 0} {r.unit || ''}</td></tr>)}</tbody>
            </table>
          )}
        </div>
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>🏆 Top 5 Products Today</h3>
          {data.top_products.length === 0 ? <div className="empty-state">No sales recorded yet today.</div> : (
            <table className="data-table"><thead><tr><th>Item</th><th>Qty Sold</th></tr></thead>
              <tbody>{data.top_products.map((p, i) => <tr key={p.id ?? i}><td>{p.product_name || p.name || 'Unnamed product'}</td><td>{p.qty ?? 0}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
