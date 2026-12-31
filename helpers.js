// tests/helpers.js — spins up a real server instance for the test suite to
// hit over HTTP, using a throwaway temporary database (never the real
// data/cafe.db) so running tests can never affect real business data.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_PORT = 4999;
const BASE = `http://127.0.0.1:${TEST_PORT}/api`;

let serverProcess = null;
let tempDir = null;

async function startTestServer() {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-test-'));
  const env = { ...process.env, CG_DATA_DIR: tempDir, PORT: String(TEST_PORT) };

  // Seed the throwaway database first (same seed script real installs use)
  await new Promise((resolve, reject) => {
    const seed = spawn('node', [path.join(__dirname, '..', 'db', 'seed.js')], { env });
    seed.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('seed failed'))));
    seed.on('error', reject);
  });

  serverProcess = spawn('node', [path.join(__dirname, '..', 'server.js')], { env });
  let ready = false;
  let stderr = '';
  serverProcess.stderr.on('data', (d) => { stderr += d.toString(); });
  serverProcess.stdout.on('data', (d) => { if (d.toString().includes('Local access')) ready = true; });

  // Poll until the server actually answers, rather than a fixed sleep
  for (let i = 0; i < 50 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) { ready = true; break; }
    } catch (e) { /* not up yet */ }
  }
  if (!ready) {
    throw new Error(`Test server did not start in time${stderr ? `: ${stderr.trim()}` : ''}`);
  }
}

function stopTestServer() {
  if (serverProcess) serverProcess.kill('SIGKILL');
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function loginAs(username, password) {
  const { data } = await api('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
  return { Authorization: `Bearer ${data.token}` };
}

module.exports = { startTestServer, stopTestServer, api, loginAs, BASE };
