// src/pages/Recipes.jsx — Recipe / Lock Sheet Management (feature 3)
import React, { useEffect, useState, useCallback } from 'react';
import api from '../api';
import { Modal, Toast } from '../components/Modal';
import { useApp } from '../context';

export default function Recipes() {
  const { settings, hasPermission } = useApp();
  const canManage = hasPermission('recipes.manage');
  const canLock = hasPermission('recipes.lock');
  const [recipes, setRecipes] = useState([]);
  const [products, setProducts] = useState([]);
  const [rawMaterials, setRawMaterials] = useState([]);
  const [editing, setEditing] = useState(null);
  const [toast, setToast] = useState('');
  const cur = settings.currency_symbol || 'Rs.';
  const load = useCallback(async () => {
    const [r, p, rm] = await Promise.all([api.get('/recipes'), api.get('/products'), api.get('/raw-materials')]);
    setRecipes(r.data); setProducts(p.data); setRawMaterials(rm.data);
  }, []);
  useEffect(() => { load(); }, [load]);
  const toggleLock = async (recipe) => {
    if (!canLock) { setToast('You do not have permission to lock/unlock recipes'); return; }
    await api.put(`/recipes/${recipe.id}/lock`, { locked: !recipe.is_locked });
    load();
  };
  const productsWithoutRecipe = products.filter((p) => !recipes.find((r) => r.product_id === p.id));
  return <div className="page">
    <div className="page-header"><div><h1>Recipe / Lock Sheet</h1><div className="page-sub">1 Product = multiple raw materials. Locked recipes can only be edited by admin.</div></div>
      <div><select className="input" style={{width:240}} onChange={(e)=>{if(e.target.value)setEditing({product_id:Number(e.target.value),items:[]});e.target.value='';}}>
        <option value="">+ Create recipe for product…</option>{productsWithoutRecipe.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
        {productsWithoutRecipe.length===0&&<div className="page-sub" style={{fontSize:11.5,marginTop:6,maxWidth:240}}>Every current product already has a recipe. Add a new product first from <b>Menu &amp; Products</b>, then come back here to give it one.</div>}
      </div></div>
    <div className="grid" style={{gridTemplateColumns:'repeat(auto-fill, minmax(320px, 1fr))'}}>{recipes.map(r=><div className="card card-pad" key={r.id}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}><h3 style={{margin:0}}>{r.product_name}</h3>{r.is_locked?<span className="badge badge-warning lock-badge">🔒 Locked</span>:<span className="badge badge-muted">Unlocked</span>}</div>
      <table className="data-table"><thead><tr><th>Raw Material</th><th>Qty</th></tr></thead><tbody>{r.items.map((it,i)=><tr key={i}><td>{it.material_name}</td><td>{it.qty} {it.unit}</td></tr>)}</tbody></table>
      <div className="page-sub" style={{margin:'8px 0'}}>Estimated cost per unit: {cur} {r.total_cost.toFixed(2)}</div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}><button className="btn btn-sm btn-outline" disabled={r.is_locked&&!canManage} onClick={()=>setEditing(r)}>{r.is_locked&&!canManage?'View Only':'Edit'}</button>
        <button className="btn btn-sm btn-outline" onClick={()=>toggleLock(r)} disabled={!canLock}>{r.is_locked?'Unlock':'Lock Recipe'}</button>
        {r.is_locked&&!canManage&&<span className="page-sub" style={{fontSize:11.5}}>🔒 Locked — only an authorized login can edit or unlock this</span>}
        {!r.is_locked&&!canManage&&<span className="page-sub" style={{fontSize:11.5}}>Only an authorized login can lock this recipe</span>}</div>
    </div>)}</div>
    {editing&&<RecipeModal recipe={editing} rawMaterials={rawMaterials} canManage={canManage} productName={products.find(p=>p.id===editing.product_id)?.name} onClose={()=>setEditing(null)}
      onSave={async(items)=>{if(items.length===0){setToast('Add at least one raw material before saving');return;}if(editing.is_locked&&!canManage){setToast('This recipe is locked — authorized users can edit it');return;}try{await api.post('/recipes',{product_id:editing.product_id,items});setEditing(null);load();setToast('Recipe saved ✓');}catch(e){setToast(e.response?.data?.error||'Could not save recipe — please try again');}}}/>}
    <Toast message={toast} onDone={()=>setToast('')}/>
  </div>;
}
function RecipeModal({recipe,rawMaterials,canManage,productName,onSave,onClose}) {
  const readOnly=recipe.is_locked&&!canManage;
  const [items,setItems]=useState((recipe.items||[]).map(it=>({raw_material_id:it.raw_material_id,qty:it.qty,material_name:it.material_name})));
  const [pick,setPick]=useState(''); const [qty,setQty]=useState(''); const [rowError,setRowError]=useState('');
  const addRow=()=>{if(!pick){setRowError('Pick a raw material first');return;}if(!qty||Number(qty)<=0){setRowError('Enter a quantity greater than 0');return;}setRowError('');const rm=rawMaterials.find(r=>r.id===Number(pick));setItems(list=>[...list,{raw_material_id:rm.id,qty:Number(qty),material_name:rm.name,unit:rm.unit}]);setPick('');setQty('');};
  const removeRow=i=>setItems(list=>list.filter((_,idx)=>idx!==i));
  return <Modal title={`Recipe — ${productName}`} onClose={onClose} width={480}>
    {readOnly&&<div className="badge badge-warning" style={{marginBottom:12}}>🔒 Locked — admin only</div>}
    <table className="data-table"><thead><tr><th>Material</th><th>Qty</th><th></th></tr></thead><tbody>{items.map((it,i)=><tr key={i}><td>{it.material_name}</td><td>{it.qty} {it.unit}</td><td>{!readOnly&&<button className="btn btn-sm btn-danger" onClick={()=>removeRow(i)}>×</button>}</td></tr>)}</tbody></table>
    {!readOnly&&<>{rawMaterials.length===0&&<div className="badge badge-warning" style={{marginBottom:10}}>No raw materials exist yet — add some in Inventory first, then come back here.</div>}
      <div className="row" style={{marginTop:12}}><select className="input" value={pick} onChange={e=>{setPick(e.target.value);setRowError('');}}><option value="">Raw material…</option>{rawMaterials.map(r=><option key={r.id} value={r.id}>{r.name} ({r.unit})</option>)}</select>
        <input className="input" type="number" placeholder="Qty" value={qty} onChange={e=>{setQty(e.target.value);setRowError('');}}/><button className="btn btn-outline" onClick={addRow}>Add</button></div>
      {rowError&&<div style={{color:'var(--danger)',fontSize:12.5,marginTop:6}}>{rowError}</div>}</>}
    <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Close</button>{!readOnly&&<button className="btn btn-primary" onClick={()=>onSave(items.map(({raw_material_id,qty})=>({raw_material_id,qty})))}>Save Recipe</button>}</div>
  </Modal>;
}
