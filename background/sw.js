// sw.js — the extension's privileged core. It holds the ApplyPal API key
// (written by the popup after login) and is the only place that talks to the
// dashboard's authed endpoints. Content scripts never see the key; they just
// message QUEUE_JOB and get a result back.

import { APPLYPAL_SERVER } from '../lib/config.js';

async function getApiKey() {
  const { apiKey } = await chrome.storage.local.get('apiKey');
  return apiKey || null;
}

// POST the scraped job to the dashboard queue as the key's owner. status:'pending'
// makes it auto-generate (the user's chosen behavior) while still sending jd_text
// so the server's F-1 visa check runs.
async function queueJob(job) {
  const apiKey = await getApiKey();
  if (!apiKey) return { ok: false, status: 401, error: 'Not signed in' };

  let res;
  try {
    res = await fetch(`${APPLYPAL_SERVER}/api/queue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ ...job, status: 'pending', source: 'extension' }),
    });
  } catch (err) {
    return { ok: false, status: 0, error: 'Network error' };
  }

  if (res.ok) {
    const item = await res.json().catch(() => ({}));
    return { ok: true, status: res.status, id: item?.id ?? null };
  }

  // Surface the server's message (e.g. "URL already in queue" → 409).
  let error = res.statusText;
  try {
    const body = await res.json();
    if (body?.error) error = body.error;
  } catch {
    /* non-JSON */
  }
  return { ok: false, status: res.status, error };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'QUEUE_JOB') {
    queueJob(msg.job).then(sendResponse);
    return true; // async response
  }
  if (msg?.type === 'OPEN_POPUP') {
    // Available Chrome 127+. If unsupported, the user can click the toolbar icon.
    chrome.action?.openPopup?.().catch(() => {});
    return false;
  }
  return false;
});

// Reflect auth state on the toolbar badge so the icon shows a green dot when
// signed in. Purely cosmetic; safe to no-op if the API is unavailable.
async function refreshBadge() {
  const key = await getApiKey();
  chrome.action.setBadgeText({ text: key ? '' : '!' });
  chrome.action.setBadgeBackgroundColor({ color: key ? '#448361' : '#D44C47' });
}
chrome.runtime.onInstalled.addListener(refreshBadge);
chrome.runtime.onStartup.addListener(refreshBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.apiKey) refreshBadge();
});
