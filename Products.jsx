// src/pages/Products.jsx — Product & Menu Management (feature 4)
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';
import { useApp } from '../context';

export default function Products() {
  const { settings } = useApp();
  const [tab, setTab] = useState('products');
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [addons, setAddons] = useState([]);
  const [editing, setEditing] = useState(null); // product being edited/created
  const [catModal, setCatModal] = useState(null);
  const [addonModal, setAddonModal] = useState(false);
  const [toast, setToast] = useState('');
  const cur = settings.currency_symbol || 'Rs.';

  const load = useCallback(async () => {
    const [p, c, a] = await Promise.all([api.get('/products'), api.get('/categories'), api.get('/addons')]);
    setProducts(p.data); setCategories(c.data); setAddons(a.data);
  }, []);
  useEffect(() => { load(); }, [load]);

  const saveProduct = async (form) => {
    if (form.id) await api.put(`/products/${form.id}`, form);
    else await api.post('/products', form);
    setEditing(null); load(); setToast('Product saved');
  };
  const deleteProduct = async (id) => { if (confirm('Delete this product?')) { await api.delete(`/products/${id}`); load(); } };

  const saveCategory = async (form) => {
    if (form.id) await api.put(`/categories/${form.id}`, form);
    else await api.post('/categories', form);
    setCatModal(null); load();
  };
  const deleteCategory = async (id) => { if (confirm('Delete this category?')) { await api.delete(`/categories/${id}`); load(); } };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>Menu & Products</h1><div className="page-sub">Manage categories, products, variants and add-ons</div></div>
        {tab === 'products' && <button className="btn btn-primary" onClick={() => setEditing({})}>+ Add Product</button>}
        {tab === 'categories' && <button className="btn btn-primary" onClick={() => setCatModal({})}>+ Add Category</button>}
        {tab === 'addons' && <button className="btn btn-primary" onClick={() => setAddonModal(true)}>+ Add Add-on</button>}
      </div>

      <div className="tabs">
        <div className={'tab' + (tab === 'products' ? ' active' : '')} onClick={() => setTab('products')}>Products</div>
        <div className={'tab' + (tab === 'categories' ? ' active' : '')} onClick={() => setTab('categories')}>Categories</div>
        <div className={'tab' + (tab === 'addons' ? ' active' : '')} onClick={() => setTab('addons')}>Add-ons</div>
      </div>

      {tab === 'products' && (
        <div className="card">
          <table className="data-table">
            <thead><tr><th></th><th>Name</th><th>Category</th><th>Price</th><th>Cost</th><th>Recipe</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}>
                  <td><div style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--accent-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>{p.image_url ? <img src={p.image_url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '☕'}</div></td>
                  <td>{p.name}{p.variants?.length > 0 && <div className="page-sub">{p.variants.length} variant(s)</div>}</td>
                  <td>{p.category_name || '-'}</td>
                  <td>{cur} {p.price}</td>
                  <td>{cur} {p.cost?.toFixed(1) || 0}</td>
                  <td>{p.has_recipe ? (p.recipe_locked ? <span className="badge badge-warning">🔒 Locked</span> : <span className="badge badge-muted">Unlocked</span>) : <span className="badge badge-muted">None</span>}</td>
                  <td>{p.is_active ? <span className="badge badge-success">Active</span> : <span className="badge badge-muted">Hidden</span>}</td>
                  <td>
                    <button className="btn btn-sm btn-outline" onClick={() => setEditing(p)}>Edit</button>{' '}
                    <button className="btn btn-sm btn-danger" onClick={() => deleteProduct(p.id)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'categories' && (
        <div className="card">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Order</th><th></th></tr></thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td><td>{c.sort_order}</td>
                  <td><button className="btn btn-sm btn-outline" onClick={() => setCatModal(c)}>Edit</button>{' '}
                  <button className="btn btn-sm btn-danger" onClick={() => deleteCategory(c.id)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'addons' && (
        <div className="card card-pad">
          <div className="grid grid-3">
            {addons.map((a) => (
              <div key={a.id} className="card card-pad">{a.name} <span className="page-sub">+{cur}{a.price}</span></div>
            ))}
            {addons.length === 0 && <div className="empty-state">No add-ons yet.</div>}
          </div>
        </div>
      )}

      {editing && (
        <ProductModal product={editing} categories={categories} allAddons={addons} onSave={saveProduct} onClose={() => setEditing(null)} onReload={load} />
      )}
      {catModal && <CategoryModal category={catModal} onSave={saveCategory} onClose={() => setCatModal(null)} />}
      {addonModal && <AddonModal onSave={async (f) => { await api.post('/addons', f); setAddonModal(false); load(); }} onClose={() => setAddonModal(false)} />}
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}

function ProductModal({ product, categories, allAddons, onSave, onClose, onReload }) {
  const [form, setForm] = useState({
    id: product.id, name: product.name || '', category_id: product.category_id || '',
    price: product.price || 0, cost: product.cost || 0, image_url: product.image_url || '', is_active: product.is_active ?? 1,
  });
  const [variants, setVariants] = useState(product.variants || []);
  const [newVariant, setNewVariant] = useState({ name: '', price_diff: 0 });
  const linkedAddonIds = (product.addons || []).map((a) => a.id);

  const handleImage = (e) => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, image_url: reader.result }));
    reader.readAsDataURL(file);
  };

  const addVariant = async () => {
    if (!product.id) { alert('Save the product first, then add variants.'); return; }
    if (!newVariant.name) return;
    await api.post(`/products/${product.id}/variants`, newVariant);
    const { data } = await api.get('/products');
    setVariants(data.find((p) => p.id === product.id)?.variants || []);
    setNewVariant({ name: '', price_diff: 0 });
    onReload();
  };
  const removeVariant = async (id) => { await api.delete(`/variants/${id}`); setVariants((v) => v.filter((x) => x.id !== id)); onReload(); };

  const toggleAddon = async (addonId) => {
    if (!product.id) { alert('Save the product first, then attach add-ons.'); return; }
    if (linkedAddonIds.includes(addonId)) await api.delete(`/products/${product.id}/addons/${addonId}`);
    else await api.post(`/products/${product.id}/addons/${addonId}`);
    onReload();
  };

  return (
    <Modal title={product.id ? 'Edit Product' : 'Add Product'} onClose={onClose} width={480}>
      <div className="field"><label>Product Image</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 60, height: 60, borderRadius: 10, background: 'var(--accent-soft)', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {form.image_url ? <img src={form.image_url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '☕'}
          </div>
          <input type="file" accept="image/*" onChange={handleImage} />
        </div>
      </div>
      <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      <div className="field"><label>Category</label>
        <select className="input" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
          <option value="">Uncategorized</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      <div className="row">
        <div className="field"><label>Selling Price</label><input className="input" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} /></div>
        <div className="field"><label>Cost (auto from recipe)</label><input className="input" type="number" value={form.cost} readOnly /></div>
      </div>
      <div className="field">
        <label><input type="checkbox" checked={!!form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active (visible on POS)</label>
      </div>

      {product.id && (
        <>
          <div className="field"><label>Variants</label>
            {variants.map((v) => (
              <div key={v.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                <span>{v.name} ({v.price_diff >= 0 ? '+' : ''}{v.price_diff})</span>
                <button className="btn btn-sm btn-danger" onClick={() => removeVariant(v.id)}>×</button>
              </div>
            ))}
            <div className="row" style={{ marginTop: 6 }}>
              <input className="input" placeholder="Name e.g. Large" value={newVariant.name} onChange={(e) => setNewVariant({ ...newVariant, name: e.target.value })} />
              <input className="input" type="number" placeholder="+Price" value={newVariant.price_diff} onChange={(e) => setNewVariant({ ...newVariant, price_diff: Number(e.target.value) })} />
              <button className="btn btn-outline btn-sm" onClick={addVariant}>Add</button>
            </div>
          </div>
          <div className="field"><label>Add-ons</label>
            {allAddons.map((a) => (
              <label key={a.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                <span><input type="checkbox" checked={linkedAddonIds.includes(a.id)} onChange={() => toggleAddon(a.id)} /> {a.name}</span>
                <span>+{a.price}</span>
              </label>
            ))}
          </div>
        </>
      )}

      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>Close</button>
        <button className="btn btn-primary" onClick={() => onSave(form)}>Save Product</button>
      </div>
    </Modal>
  );
}

function CategoryModal({ category, onSave, onClose }) {
  const [form, setForm] = useState({ id: category.id, name: category.name || '', sort_order: category.sort_order || 0 });
  return (
    <Modal title={category.id ? 'Edit Category' : 'Add Category'} onClose={onClose}>
      <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      <div className="field"><label>Sort Order</label><input className="input" type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} /></div>
      <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(form)}>Save</button></div>
    </Modal>
  );
}

function AddonModal({ onSave, onClose }) {
  const [form, setForm] = useState({ name: '', price: 0 });
  return (
    <Modal title="Add Add-on" onClose={onClose}>
      <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      <div className="field"><label>Price</label><input className="input" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} /></div>
      <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave(form)}>Save</button></div>
    </Modal>
  );
}
