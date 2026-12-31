// src/pages/Inventory.jsx — Inventory & Stock Management (feature 2)
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';

export default function Inventory() {
  const [items, setItems] = useState([]);
  const [newModal, setNewModal] = useState(false);
  const [entryModal, setEntryModal] = useState(null);
  const [ledgerModal, setLedgerModal] = useState(null);
  const [toast, setToast] = useState('');

  const load = useCallback(() => api.get('/raw-materials').then((r) => setItems(r.data)), []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Inventory & Stock</h1><div className="page-sub">Opening stock, stock in/out, wastage, and reorder alerts</div></div>
        <button className="btn btn-primary" onClick={() => setNewModal(true)}>+ Add Raw Material</button>
      </div>

      <div className="card">
        <table className="data-table">
          <thead><tr><th>Item</th><th>Unit</th><th>Opening</th><th>Current Stock</th><th>Reorder Level</th><th>Cost/Unit</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{r.unit}</td><td>{r.opening_stock}</td>
                <td style={{ fontWeight: 700 }}>{r.current_stock}</td>
                <td>{r.reorder_level}</td><td>{r.cost_per_unit}</td>
                <td>{r.low_stock ? <span className="badge badge-danger">Low Stock</span> : <span className="badge badge-success">OK</span>}</td>
                <td>
                  <button className="btn btn-sm btn-outline" onClick={() => setEntryModal(r)}>Stock Entry</button>{' '}
                  <button className="btn btn-sm btn-outline" onClick={() => setLedgerModal(r)}>History</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {newModal && (
        <NewMaterialModal onClose={() => setNewModal(false)} onSave={async (f) => { await api.post('/raw-materials', f); setNewModal(false); load(); setToast('Raw material added'); }} />
      )}
      {entryModal && (
        <StockEntryModal material={entryModal} onClose={() => setEntryModal(null)}
          onSave={async (f) => { await api.post(`/raw-materials/${entryModal.id}/stock-entry`, f); setEntryModal(null); load(); setToast('Stock updated'); }} />
      )}
      {ledgerModal && <LedgerModal material={ledgerModal} onClose={() => setLedgerModal(null)} />}
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}

function NewMaterialModal({ onClose, onSave }) {
  const [form, setForm] = useState({ name: '', unit: 'g', opening_stock: 0, reorder_level: 0, cost_per_unit: 0 });
  return (
    <Modal title="Add Raw Material" onClose={onClose}>
      <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      <div className="row">
        <div className="field"><label>Unit</label>
          <select className="input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
            {['g', 'kg', 'ml', 'l', 'pcs'].map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        <div className="field"><label>Opening Stock</label><input className="input" type="number" value={form.opening_stock} onChange={(e) => setForm({ ...form, opening_stock: Number(e.target.value) })} /></div>
      </div>
      <div className="row">
        <div className="field"><label>Reorder Level</label><input className="input" type="number" value={form.reorder_level} onChange={(e) => setForm({ ...form, reorder_level: Number(e.target.value) })} /></div>
        <div className="field"><label>Cost per Unit</label><input className="input" type="number" value={form.cost_per_unit} onChange={(e) => setForm({ ...form, cost_per_unit: Number(e.target.value) })} /></div>
      </div>
      <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(form)}>Save</button></div>
    </Modal>
  );
}

function StockEntryModal({ material, onClose, onSave }) {
  const [type, setType] = useState('in');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  return (
    <Modal title={`Stock Entry — ${material.name}`} onClose={onClose}>
      <div className="field"><label>Type</label>
        <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="in">Stock In / Purchase</option>
          <option value="out">Stock Out</option>
          <option value="wastage">Wastage</option>
          <option value="adjustment">Adjustment (correction)</option>
        </select>
      </div>
      <div className="field"><label>Quantity ({material.unit})</label><input className="input" type="number" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
      <div className="field"><label>Note</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></div>
      <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave({ type, qty: Number(qty), note })}>Save</button></div>
    </Modal>
  );
}

function LedgerModal({ material, onClose }) {
  const [tx, setTx] = useState([]);
  useEffect(() => { api.get(`/raw-materials/${material.id}/transactions`).then((r) => setTx(r.data)); }, [material]);
  return (
    <Modal title={`Stock History — ${material.name}`} onClose={onClose} width={520}>
      <table className="data-table">
        <thead><tr><th>Date</th><th>Type</th><th>Qty</th><th>Note</th></tr></thead>
        <tbody>
          {tx.map((t) => (
            <tr key={t.id}>
              <td>{new Date(t.created_at).toLocaleString()}</td>
              <td><span className={'badge ' + (['in', 'purchase', 'opening'].includes(t.type) ? 'badge-success' : t.type === 'sale' ? 'badge-muted' : 'badge-danger')}>{t.type}</span></td>
              <td>{t.qty}</td><td className="page-sub">{t.note}</td>
            </tr>
          ))}
          {tx.length === 0 && <tr><td colSpan={4} className="empty-state">No movement recorded yet.</td></tr>}
        </tbody>
      </table>
      <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Close</button></div>
    </Modal>
  );
}
