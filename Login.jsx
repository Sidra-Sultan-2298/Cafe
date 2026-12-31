// src/pages/Login.jsx
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context';

export default function Login() {
  const { login, settings } = useApp();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(username, password);
      nav('/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed. Please check the server is running.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-screen">
      {/* Left: brand / marketing panel — hidden on narrow screens */}
      <div className="login-aside">
        <div className="login-aside-glow" aria-hidden="true" />
        <div className="login-aside-grid" aria-hidden="true" />
        <div className="login-aside-content">
          <div className="login-brand-mark">
            {settings.cafe_logo
              ? <img src={settings.cafe_logo} alt="" />
              : <span>{(settings.cafe_name || 'The Common Grounds').trim().charAt(0)}</span>}
          </div>
          <h1>{settings.cafe_name || 'The Common Grounds'}</h1>
          <p>{settings.cafe_tagline || 'Everything the till, the kitchen and the back office need — in one calm, fast workspace.'}</p>
          <ul className="login-aside-points">
            <li><span className="dot" />Point of sale &amp; kitchen tickets</li>
            <li><span className="dot" />Inventory with recipe-based stock</li>
            <li><span className="dot" />People, payroll &amp; reporting</li>
          </ul>
        </div>
        <div className="login-aside-foot">Runs entirely on your own network — no cloud required.</div>
      </div>

      {/* Right: the actual sign-in form */}
      <div className="login-form-pane">
        <div className="login-form-wrap">
          <div className="login-form-head">
            <div className="login-mini-mark">
              {settings.cafe_logo
                ? <img src={settings.cafe_logo} alt="" />
                : <span>{(settings.cafe_name || 'The Common Grounds').trim().charAt(0)}</span>}
            </div>
            <h2>Welcome back</h2>
            <p>Sign in to open today's shift.</p>
          </div>

          <form onSubmit={submit} className="login-form">
            <div className="field">
              <label htmlFor="login-username">Username</label>
              <input
                id="login-username"
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                autoComplete="username"
                placeholder="e.g. manager"
              />
            </div>
            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div className="login-pw-wrap">
                <input
                  id="login-password"
                  className="input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  className="login-pw-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  tabIndex={-1}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {error && <div className="login-error">{error}</div>}

            <button className="btn btn-primary btn-block login-submit" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign In'}
            </button>
          </form>

          <div className="login-form-foot">Ask a manager if you don't have login details yet.</div>
        </div>
      </div>
    </div>
  );
}
