// src/context.jsx — Auth + global settings (theme/language/cafe branding) context
import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api from './api';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }) {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem('cg_user');
    return raw ? JSON.parse(raw) : null;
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

  const loadFullSettings = useCallback(async () => {
    if (!user) return;
    try {
      const { data } = await api.get('/settings');
      setSettings((s) => ({ ...s, ...data }));
    } catch (e) { /* ignore */ }
  }, [user]);

  useEffect(() => { loadPublicSettings(); }, [loadPublicSettings]);
  useEffect(() => { if (user) loadFullSettings(); }, [user, loadFullSettings]);
  useEffect(() => {
    if (!localStorage.getItem('cg_token')) return;
    api.get('/auth/me').then(({data}) => { setUser(data); localStorage.setItem('cg_user', JSON.stringify(data)); }).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme || 'light');
    document.documentElement.setAttribute('data-lang', settings.language || 'en');
  }, [settings.theme, settings.language]);

  const login = async (username, password) => {
    const { data } = await api.post('/auth/login', { username, password });
    localStorage.setItem('cg_token', data.token);
    localStorage.setItem('cg_user', JSON.stringify(data.user));
    setUser(data.user);
    await loadFullSettings();
    return data.user;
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
