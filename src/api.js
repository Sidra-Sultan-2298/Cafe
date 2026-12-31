// src/api.js — centralized API client
import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('cg_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('cg_token');
      localStorage.removeItem('cg_user');
      // This app uses HashRouter; redirect within the hash so Vercel never
      // receives a non-existent /login server path.
      if (!location.hash.includes('/login')) location.hash = '#/login';
    }
    return Promise.reject(err);
  }
);

export default api;

// Helper to build a downloadable export link (opened in new tab; auth via query would be
// needed for a plain <a>, so we fetch as blob to keep the Bearer token flow consistent).
export async function downloadExport(path, filename) {
  const token = localStorage.getItem('cg_token');
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Export failed');
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}


export async function openExport(path) {
  const token = localStorage.getItem('cg_token');
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Export failed');
  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) { const a = document.createElement('a'); a.href = url; a.download = 'print.pdf'; a.click(); }
  setTimeout(() => window.URL.revokeObjectURL(url), 60000);
}
