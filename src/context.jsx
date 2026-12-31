// src/context.jsx — Auth + global settings (theme/language/cafe branding) context
import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api from './api';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

// Normalize the different admin fields returned by older and newer API versions.
// Only an explicitly named Super Admin is promoted; ordinary staff permissions stay unchanged.
function normalizeUser(value) {
  if (!value || typeof value !== 'object') return value;
  const roleNames = [value.role, value.role_name, value.roleName, ...(Array.isArray(value.roles) ? value.roles : [])]
    .filter(Boolean).map(role => String(typeof role === 'object' ? (role.name || role.role || '') : role).trim().toLowerCase().replace(/[_-]+/g, ' '));
  const isSuperAdmin = value.is_super_admin === true || value.isSuperAdmin === true ||
    roleNames.some(role => role === 'super admin' || role === 'superadmin');
  return { ...value, is_super_admin: isSuperAdmin, permissions: Array.isArray(value.permissions) ? value.permissions : [] };
}

export function AppProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('cg_user');
    if (!raw) return null;
    try { return normalizeUser(JSON.parse(raw)); } catch { return null; }
  });
  const [settings, setSettings] = useState({
    cafe_name: 'The Common Grounds', cafe_tagline: '', cafe_logo: '', theme: 'light', language: 'en',
  });

  const loadPublicSettings = useCallback(async () => {
    try {
      const { data } = await api.get('/settings/public');
      setSettings((s) => ({ ...s, ...data }));
    } catch (e) { /* backend may not be up yet */ }
  }, []);

  const loadFullSettings = useCallback(async (force = false) => {
    if (!user && !force) return;
    try {
      const { data } = await api.get('/settings');
      setSettings((s) => ({ ...s, ...data }));
    } catch (e) { /* ignore */ }
  }, [user]);

  useEffect(() => { loadPublicSettings(); }, [loadPublicSettings]);
  useEffect(() => { if (user) loadFullSettings(); }, [user, loadFullSettings]);
  useEffect(() => {
    if (!localStorage.getItem('cg_token')) return;
    api.get('/auth/me').then(({data}) => { const normalized = normalizeUser(data); setUser(normalized); localStorage.setItem('cg_user', JSON.stringify(normalized)); }).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme || 'light');
    document.documentElement.setAttribute('data-lang', settings.language || 'en');
  }, [settings.theme, settings.language]);

  const login = async (username, password) => {
    const { data } = await api.post('/auth/login', { username, password });
    localStorage.setItem('cg_token', data.token);
    const normalized = normalizeUser(data.user);
    localStorage.setItem('cg_user', JSON.stringify(normalized));
    setUser(normalized);
    // The callback may still close over the pre-login (null) user. Force the
    // settings request after credentials are accepted.
    await loadFullSettings(true);
    return normalized;
  };

  const logout = () => {
    localStorage.removeItem('cg_token');
    localStorage.removeItem('cg_user');
    setUser(null);
  };

  const setTheme = async (theme) => {
    setSettings((s) => ({ ...s, theme }));
    if (user) await api.put('/settings/preference', { theme });
  };
  const setLanguage = async (language) => {
    setSettings((s) => ({ ...s, language }));
    if (user) await api.put('/settings/preference', { language });
  };

  const hasPermission = useCallback((permission) => !!user && (!!user.is_super_admin || (user.permissions || []).includes(permission)), [user]);
  const hasAnyPermission = useCallback((permissions) => permissions.some(hasPermission), [hasPermission]);

  return (
    <AppCtx.Provider value={{ user, login, logout, settings, setSettings, setTheme, setLanguage, reloadSettings: loadFullSettings, hasPermission, hasAnyPermission }}>
      {children}
    </AppCtx.Provider>
  );
}
