// src/pages/Customers.jsx — Customer Management (feature 10)
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';

export default function Customers() {
  const [list, setList] = useState([]);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null);
  const [detail, setDetail] = useState(null);
  const [toast, setToast] = useState('');

  const load = useCallback(() => api.get('/customers', { params: q ? { q } : {} }).then((r) => setList(r.data)), [q]);
  useEffect(() => { load(); }, [load]);

  const openDetail = async (c) => { const { data } = await api.get(`/customers/${c.id}`); setDetail(data); };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Customers</h1><div className="page-sub">Save customer name, phone, order history & loyalty points</div></div>
        <button className="btn btn-primary" onClick={() => setModal({})}>+ Add Customer</button>
      </div>

      <input className="input" style={{ maxWidth: 320, marginBottom: 14 }} placeholder="Search by name or phone…" value={q} onChange={(e) => setQ(e.target.value)} />

      <div className="card">
        <table className="data-table">
          <thead><tr><th>Name</th><th>Phone</th><th>Loyalty Points</th><th></th></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td><td>{c.phone || '-'}</td><td>{c.loyalty_points}</td>
                <td><button className="btn btn-sm btn-outline" onClick={() => openDetail(c)}>View</button>{' '}
                <button className="btn btn-sm btn-outline" onClick={() => setModal(c)}>Edit</button></td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={4} className="empty-state">No customers yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {modal && (
        <CustomerModal customer={modal} onClose={() => setModal(null)}
          onSave={async (f) => { if (f.id) await api.put(`/customers/${f.id}`, f); else await api.post('/customers', f); setModal(null); load(); setToast('Saved'); }} />
      )}
      {detail && (
        <Modal title={detail.name} onClose={() => setDetail(null)} width={480}>
          <div className="page-sub" style={{ marginBottom: 10 }}>{detail.phone} · {detail.loyalty_points} loyalty points</div>
          <table className="data-table">
            <thead><tr><th>Order #</th><th>Total</th><th>Status</th><th>Date</th></tr></thead>
            <tbody>
              {detail.order_history.map((o) => (
                <tr key={o.id}><td>{o.order_no}</td><td>{o.total}</td><td>{o.status}</td><td>{new Date(o.created_at).toLocaleDateString()}</td></tr>
              ))}
              {detail.order_history.length === 0 && <tr><td colSpan={4} className="empty-state">No orders yet.</td></tr>}
            </tbody>
          </table>
          <div className="modal-actions"><button className="btn btn-outline" onClick={() => setDetail(null)}>Close</button></div>
        </Modal>
      )}
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}

function CustomerModal({ customer, onClose, onSave }) {
  const [form, setForm] = useState({ id: customer.id, name: customer.name || '', phone: customer.phone || '' });
  return (
    <Modal title={customer.id ? 'Edit Customer' : 'Add Customer'} onClose={onClose}>
      <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      <div className="field"><label>Phone</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
      <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(form)}>Save</button></div>
    </Modal>
  );
}
