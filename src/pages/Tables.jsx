// src/pages/Tables.jsx — Table Management: floor plan, assign, merge (feature 8)
import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api';
import { Modal, Toast } from '../components/Modal';
import { useApp } from '../context';

export default function Tables() {
  const {settings,hasPermission}=useApp(); const nav=useNavigate();
  const [tables,setTables]=useState([]); const [newModal,setNewModal]=useState(false);
  const [mergeMode,setMergeMode]=useState(false); const [mergeFrom,setMergeFrom]=useState(null); const [toast,setToast]=useState('');
  const cur=settings.currency_symbol||'Rs.';
  const load=useCallback(()=>api.get('/tables').then(r=>setTables(r.data)),[]);
  useEffect(()=>{load();const t=setInterval(load,8000);return()=>clearInterval(t);},[load]);
  const onTileClick=async t=>{if(mergeMode){if(!mergeFrom){setMergeFrom(t);return;}if(mergeFrom.id===t.id){setMergeFrom(null);return;}await api.post(`/tables/${mergeFrom.id}/merge/${t.id}`);setMergeMode(false);setMergeFrom(null);load();setToast('Tables merged');return;}nav('/pos');};
  return <div className="page"><div className="page-header"><div><h1>Table Management</h1><div className="page-sub">Tap a free table to seat guests in POS, or merge tables for a large group</div></div>
    <div style={{display:'flex',gap:8}}><button className={'btn '+(mergeMode?'btn-primary':'btn-outline')} onClick={()=>{setMergeMode(m=>!m);setMergeFrom(null);}}>{mergeMode?'Cancel Merge':'Merge Tables'}</button>
      {hasPermission('tables.manage')&&<button className="btn btn-primary" onClick={()=>setNewModal(true)}>+ Add Table</button>}</div></div>
    {mergeMode&&<div className="badge badge-warning" style={{marginBottom:12}}>{mergeFrom?`Selected ${mergeFrom.name} — now tap the table to merge into it`:'Tap the primary table first'}</div>}
    <div className="floor-plan">{tables.map(t=><button key={t.id} className={`table-tile ${t.status}`} style={{left:t.pos_x,top:t.pos_y}} onClick={()=>onTileClick(t)}>
      <div>{t.name}</div><div className="page-sub" style={{fontSize:10}}>{t.capacity} seats</div>{t.active_order&&<div className="t-total">{cur} {t.active_order.total.toFixed(0)}</div>}</button>)}</div>
    <div style={{display:'flex',gap:16,marginTop:14,fontSize:13}}><Legend color="var(--success)" label="Free"/><Legend color="var(--danger)" label="Occupied"/><Legend color="var(--text-soft)" label="Merged"/></div>
    {newModal&&<NewTableModal onClose={()=>setNewModal(false)} onSave={async f=>{await api.post('/tables',f);setNewModal(false);load();}}/>}
    <Toast message={toast} onDone={()=>setToast('')}/>
  </div>;
}
function Legend({color,label}){return <div style={{display:'flex',alignItems:'center',gap:6}}><span style={{width:12,height:12,borderRadius:4,background:color,display:'inline-block'}}/>{label}</div>;}
function NewTableModal({onClose,onSave}){const [form,setForm]=useState({name:'',floor:'Main Floor',capacity:2,pos_x:20,pos_y:20});return <Modal title="Add Table" onClose={onClose}>
  <div className="field"><label>Table Name</label><input className="input" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></div>
  <div className="row"><div className="field"><label>Floor</label><input className="input" value={form.floor} onChange={e=>setForm({...form,floor:e.target.value})}/></div><div className="field"><label>Capacity</label><input className="input" type="number" value={form.capacity} onChange={e=>setForm({...form,capacity:Number(e.target.value)})}/></div></div>
  <div className="modal-actions"><button className="btn btn-outline" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={()=>onSave(form)}>Save</button></div>
</Modal>;}
