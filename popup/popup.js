// popup.js — the same ApplyPal login the dashboard uses, ported to the popup.
// Login/register return the account's api_key in the response body; we stash it
// in chrome.storage.local and the service worker uses it to queue jobs as this
// exact account (identical identity to config/queue.yml and the /loop).
//
// We deliberately do NOT use cookies: browsers block credentialed cross-origin
// requests when the server sends Access-Control-Allow-Origin '*', so the
// extension is pure API-key auth, just like the /loop client.

const APPLYPAL_SERVER = 'https://applypal.fly.dev';

const $ = (id) => document.getElementById(id);
let mode = 'login'; // 'login' | 'register'

// ── Views ──────────────────────────────────────────────────────────────────

function showError(msg) {
  const el = $('error');
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = msg;
  el.hidden = false;
}

function setMode(next) {
  mode = next;
  $('tab-login').classList.toggle('active', mode === 'login');
  $('tab-register').classList.toggle('active', mode === 'register');
  $('display-field').hidden = mode !== 'register';
  $('invite-field').hidden = mode !== 'register';
  $('password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('submit').textContent = mode === 'login' ? 'Sign in' : 'Create account';
  showError(null);
}

function renderAccount(displayName) {
  $('auth-view').hidden = true;
  $('key-view').hidden = true;
  $('account-view').hidden = false;
  $('account-name').textContent = displayName || 'Signed in';
  $('account-avatar').textContent = (displayName || 'A').charAt(0).toUpperCase();
}

function renderLogin() {
  $('account-view').hidden = true;
  $('key-view').hidden = true;
  $('auth-view').hidden = false;
}

function showKeyError(msg) {
  const el = $('key-error');
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = msg;
  el.hidden = false;
}

// ── API ──────────────────────────────────────────────────────────────────

async function api(path, body) {
  const res = await fetch(`${APPLYPAL_SERVER}/api${path}`, {
    method: body ? 'POST' : 'GET',
    // No credentials/cookies — pure API-key auth (see header note).
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); if (j?.error) msg = j.error; } catch { /* */ }
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : null;
}

// ── Handlers ───────────────────────────────────────────────────────────────

async function onSubmit(e) {
  e.preventDefault();
  showError(null);
  const btn = $('submit');
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = 'Please wait…';

  try {
    const username = $('username').value.trim();
    const password = $('password').value;
    let resp;
    if (mode === 'login') {
      resp = await api('/auth/login', { username, password });
    } else {
      resp = await api('/auth/register', {
        username,
        password,
        display_name: $('display').value.trim() || username,
        invite_code: $('invite').value.trim() || undefined,
      });
    }
    if (!resp?.api_key) throw new Error('Signed in, but the server returned no API key');
    const displayName = resp.user?.display_name || username;
    await chrome.storage.local.set({ apiKey: resp.api_key, displayName });
    renderAccount(displayName);
  } catch (err) {
    showError(err.message || 'Something went wrong');
    btn.disabled = false;
    btn.textContent = original;
  }
}

// API-key fallback: validate the pasted key with a Bearer /auth/me call. This
// needs no cookies and no server deploy — /auth/me already accepts Bearer auth,
// so it works against the current prod server today.
async function onKeySubmit(e) {
  e.preventDefault();
  showKeyError(null);
  const btn = $('key-submit');
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const apiKey = $('apikey').value.trim();
    if (!apiKey) throw new Error('Paste your API key');
    const res = await fetch(`${APPLYPAL_SERVER}/api/auth/me`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) throw new Error(res.status === 401 ? 'Invalid API key' : `Server error ${res.status}`);
    const me = await res.json();
    const displayName = me.display_name || me.username || 'Signed in';
    await chrome.storage.local.set({ apiKey, displayName });
    renderAccount(displayName);
  } catch (err) {
    showKeyError(err.message || 'Something went wrong');
    btn.disabled = false;
    btn.textContent = original;
  }
}

async function onSignout() {
  // Local-only: just drop the stored key. No server round-trip needed.
  await chrome.storage.local.remove(['apiKey', 'displayName']);
  renderLogin();
}

// ── Boot ───────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  $('tab-login').addEventListener('click', () => setMode('login'));
  $('tab-register').addEventListener('click', () => setMode('register'));
  $('auth-form').addEventListener('submit', onSubmit);
  $('signout').addEventListener('click', onSignout);

  // API-key fallback toggle.
  $('use-key').addEventListener('click', () => {
    $('auth-view').hidden = true;
    $('key-view').hidden = false;
    showKeyError(null);
  });
  $('key-back').addEventListener('click', renderLogin);
  $('key-form').addEventListener('submit', onKeySubmit);

  // Already signed in? Jump straight to the account view.
  const { apiKey, displayName } = await chrome.storage.local.get(['apiKey', 'displayName']);
  if (apiKey) renderAccount(displayName);
  else renderLogin();
});
