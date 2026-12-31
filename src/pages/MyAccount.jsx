// src/pages/MyAccount.jsx — every logged-in user (any role) can set their OWN
// password here, without needing to know or see anyone else's password.
import React, { useState } from 'react';
import api from '../api';
import { Toast } from '../components/Modal';
import { useApp } from '../context';

export default function MyAccount() {
  const { user } = useApp();
  const [current_password, setCurrent] = useState('');
  const [new_password, setNewPw] = useState('');
  const [confirm_password, setConfirm] = useState('');
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (new_password !== confirm_password) { setError('New password and confirmation do not match'); return; }
    try {
      await api.put('/auth/me/password', { current_password, new_password });
      setCurrent(''); setNewPw(''); setConfirm('');
      setToast('Password changed successfully');
    } catch (e) {
      setError(typeof e.response?.data?.error === 'string' ? e.response.data.error : (e.response?.data?.error?.message || 'Could not change password'));
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div><h1>My Account</h1><div className="page-sub">Change your own login password</div></div>
      </div>

      <div className="card card-pad" style={{ maxWidth: 420 }}>
        <div className="field"><label>Signed in as</label><div style={{ fontWeight: 600 }}>{user?.name} ({user?.username}) — {user?.role}</div></div>

        <form onSubmit={submit}>
          <div className="field">
            <label>Current Password</label>
            <input className="input" type="password" value={current_password} onChange={(e) => setCurrent(e.target.value)} required />
          </div>
          <div className="field">
            <label>New Password</label>
            <input className="input" type="password" value={new_password} onChange={(e) => setNewPw(e.target.value)} required minLength={4} />
          </div>
          <div className="field">
            <label>Confirm New Password</label>
            <input className="input" type="password" value={confirm_password} onChange={(e) => setConfirm(e.target.value)} required minLength={4} />
          </div>
          {error && <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 12 }}>{error}</div>}
          <button className="btn btn-primary">Change Password</button>
        </form>
      </div>
      <Toast message={toast} onDone={() => setToast('')} />
    </div>
  );
}
