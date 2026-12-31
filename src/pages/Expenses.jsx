// src/pages/Expenses.jsx — Expense Entry (feature 5), with optional
// inventory items. A bill for kitchen/bakery/other supplies can be entered
// as items (name, qty, cost) instead of just a lump amount — this both
// records the spend AND automatically stocks those items into Inventory.
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';
import { useApp } from '../context';

const CATEGORIES = ['Kitchen', 'Bakery', 'Cold Bar', 'Rent', 'Salaries & Wages', 'Utility Bill', 'Maintenance', 'Marketing', 'Other'];

export default function Expenses() {
  const { settings } = useApp();
  const [list, setList] = useState([]);
  const [rawMaterials, setRawMaterials] = useState([]);
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const cur = settings.currency_symbol || 'Rs.';

  const load = useCallback(() => api.get('/expenses').then((r) => setList(r.data)), []);
  useEffect(() => { load(); api.get('/raw-materials').then((r) => setRawMaterials(r.data)); }, [load]);

  const total = list.reduce((s, e) => s + e.amount, 0);
  const inventorySpend = list.filter((e) => e.items?.length > 0).reduce((s, e) => s + e.amount, 0);

  const deleteExpense = async (e) => {
    if (!confirm(e.items?.length > 0
      ? `This expense added stock for ${e.items.length} item(s) to Inventory. Deleting it will NOT remove that stock automatically. Continue?`
      : 'Delete this expense?')) return;
    const { data } = await api.delete(`/expenses/${e.id}`);
    load();
    setToast(data.note || 'Expense deleted');
  };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Expenses</h1><div className="page-sub">Bills, supplies, rent, salary, and other operating costs</div></div>
        <button className="btn btn-primary" onClick={() => setModal({})}>+ Add Expense</button>
      </div>

      <div className="grid grid-3" style={{ maxWidth: 700, marginBottom: 16 }}>
        <div className="stat-card">
          <div className="stat-label">Total Recorded</div>
          <div className="stat-value" style={{ fontSize: 24 }}>{cur} {total.toFixed(0)}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Of which: Inventory Purchases</div>
          <div className="stat-value" style={{ fontSize: 24 }}>{cur} {inventorySpend.toFixed(0)}</div>
        </div>
      </div>

      <div className="card">
        <table className="data-table">
          <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Items</th><th>Amount</th><th>By</th><th></th></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id}>
                <td>{e.expense_date}</td><td><span className="badge badge-muted">{e.category}</span></td>
                <td>{e.description}</td>
                <td>
                  {e.items?.length > 0 ? (
                    <div className="page-sub">{e.items.map((it) => `${it.qty} ${it.unit} ${it.material_name}`).join(', ')}</div>
                  ) : '—'}
                </td>
                <td>{cur} {e.amount.toFixed(0)}</td><td className="page-sub">{e.created_by_name}</td>
                <td><button className="btn btn-sm btn-danger" onClick={() => deleteExpense(e)}>Delete</button></td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={7} className="empty-state">No expenses recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {modal && (
        <ExpenseModal rawMaterials={rawMaterials} onClose={() => setModal(null)}
          onSave={async (f) => {
            const { data } = await api.post('/expenses', f);
            setModal(null); load();
            setToast(data.message || 'Expense recorded');
          }} />
      )}
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}

function ExpenseModal({ rawMaterials, onClose, onSave }) {
  const [mode, setMode] = useState('general'); // 'general' | 'inventory'
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [expense_date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [items, setItems] = useState([]);

  // item-row entry state
  const [pick, setPick] = useState('');
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('g');
  const [qty, setQty] = useState('');
  const [costPerUnit, setCostPerUnit] = useState('');
  const [rowError, setRowError] = useState('');

  const addItem = () => {
    if (!pick && !newName) { setRowError('Pick an existing item, or type a new item name'); return; }
    if (!qty || Number(qty) <= 0) { setRowError('Enter a quantity greater than 0'); return; }
    if (!costPerUnit || Number(costPerUnit) < 0) { setRowError('Enter a cost per unit'); return; }
    setRowError('');
    if (pick) {
      const rm = rawMaterials.find((r) => r.id === Number(pick));
      setItems((list) => [...list, { raw_material_id: rm.id, label: rm.name, unit: rm.unit, qty: Number(qty), cost_per_unit: Number(costPerUnit) }]);
    } else {
      setItems((list) => [...list, { new_material_name: newName, new_material_unit: newUnit, label: `${newName} (new item)`, unit: newUnit, qty: Number(qty), cost_per_unit: Number(costPerUnit) }]);
    }
    setPick(''); setNewName(''); setQty(''); setCostPerUnit('');
  };
  const removeItem = (i) => setItems((list) => list.filter((_, idx) => idx !== i));
  const itemsTotal = items.reduce((s, it) => s + it.qty * it.cost_per_unit, 0);

  const save = () => {
    if (mode === 'inventory') {
      if (items.length === 0) return;
      onSave({ category, description, expense_date, items: items.map(({ label, unit, ...rest }) => rest) });
    } else {
      if (!amount) return;
      onSave({ category, description, expense_date, amount: Number(amount) });
    }
  };

  return (
    <Modal title="Add Expense" onClose={onClose} width={480}>
      <div className="tabs" style={{ marginBottom: 16 }}>
        <div className={'tab' + (mode === 'general' ? ' active' : '')} onClick={() => setMode('general')}>General Expense</div>
        <div className={'tab' + (mode === 'inventory' ? ' active' : '')} onClick={() => setMode('inventory')}>Inventory Item Purchase</div>
      </div>

      <div className="field"><label>Category</label>
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
      </div>
      <div className="row">
        <div className="field"><label>Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></div>
        <div className="field"><label>Date</label><input className="input" type="date" value={expense_date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>

      {mode === 'general' ? (
        <div className="field"><label>Amount</label><input className="input" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      ) : (
        <>
          <p className="page-sub" style={{ marginBottom: 10 }}>
            Add each item on this bill — this stocks it into Inventory automatically, and the total amount is calculated from the items below.
          </p>
          {items.length > 0 && (
            <table className="data-table" style={{ marginBottom: 10 }}>
              <thead><tr><th>Item</th><th>Qty</th><th>Cost/Unit</th><th>Amount</th><th></th></tr></thead>
              <tbody>
                {items.map((it, i) => (
                  <tr key={i}>
                    <td>{it.label}</td><td>{it.qty} {it.unit}</td><td>{it.cost_per_unit}</td>
                    <td>{(it.qty * it.cost_per_unit).toFixed(0)}</td>
                    <td><button className="btn btn-sm btn-danger" onClick={() => removeItem(i)}>×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="field">
            <label>Item</label>
            <select className="input" value={pick} onChange={(e) => { setPick(e.target.value); setNewName(''); setRowError(''); }}>
              <option value="">Select existing item…</option>
              {rawMaterials.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.unit})</option>)}
            </select>
            <div className="page-sub" style={{ fontSize: 11.5, margin: '6px 0' }}>— or, if it's not in Inventory yet —</div>
            <div className="row">
              <input className="input" placeholder="New item name" value={newName} onChange={(e) => { setNewName(e.target.value); setPick(''); setRowError(''); }} />
              <select className="input" value={newUnit} onChange={(e) => setNewUnit(e.target.value)}>
                {['g', 'kg', 'ml', 'l', 'pcs'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
          <div className="row">
            <div className="field"><label>Quantity</label><input className="input" type="number" value={qty} onChange={(e) => { setQty(e.target.value); setRowError(''); }} /></div>
            <div className="field"><label>Cost per Unit</label><input className="input" type="number" value={costPerUnit} onChange={(e) => { setCostPerUnit(e.target.value); setRowError(''); }} /></div>
          </div>
          <button className="btn btn-outline btn-sm" onClick={addItem}>+ Add Item to Bill</button>
          {rowError && <div style={{ color: 'var(--danger)', fontSize: 12.5, marginTop: 6 }}>{rowError}</div>}

          <div style={{ fontWeight: 700, fontSize: 16, marginTop: 14 }}>Total: {itemsTotal.toFixed(0)}</div>
        </>
      )}

      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={mode === 'inventory' ? items.length === 0 : !amount} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}
