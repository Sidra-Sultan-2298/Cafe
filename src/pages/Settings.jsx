import React,{useEffect,useState} from 'react';
import api from '../api';
import {useApp} from '../context';
export default function Settings(){
 const {settings}=useApp();const [data,setData]=useState(settings||{});const [saving,setSaving]=useState(false);const [message,setMessage]=useState('');
 useEffect(()=>setData(settings||{}),[settings]);
 const change=(key,value)=>setData(d=>({...d,[key]:value}));
 const save=async()=>{setSaving(true);setMessage('');try{await api.put('/settings',data);setMessage('Settings saved.');}catch(e){setMessage(e.response?.data?.error||'Could not save settings.');}finally{setSaving(false)}};
 return <div className="page"><div className="page-header"><div><h1>Settings</h1><div className="page-sub">Cafe identity and billing preferences.</div></div><button className="btn btn-primary" disabled={saving} onClick={save}>{saving?'Saving…':'Save Settings'}</button></div>
 <div className="card card-pad" style={{maxWidth:680}}><div className="field"><label>Cafe Name</label><input className="input" value={data.cafe_name||''} onChange={e=>change('cafe_name',e.target.value)}/></div>
 <div className="field"><label>Currency Symbol</label><input className="input" value={data.currency_symbol||''} onChange={e=>change('currency_symbol',e.target.value)}/></div>
 <div className="field"><label>Phone</label><input className="input" value={data.phone||''} onChange={e=>change('phone',e.target.value)}/></div>
 <div className="field"><label>Address</label><textarea className="input" rows="3" value={data.address||''} onChange={e=>change('address',e.target.value)}/></div>
 {message&&<p className="page-sub">{message}</p>}</div></div>;
}
