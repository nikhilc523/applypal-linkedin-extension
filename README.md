# ApplyPal — LinkedIn Track extension

A Chrome extension (Manifest V3) that adds a **Track** pill next to Apply/Save on
any LinkedIn job, styled to match LinkedIn's native buttons. One click scrapes the
job from the page and drops it into your ApplyPal dashboard queue — as the **same
account** your `/loop` and Apify pipeline use.

No Apify credits, no copy-pasting URLs. Sign in once with your dashboard username +
password (or paste your API key); the extension stores your account's API key and
queues jobs with it.

## How it works

```
LinkedIn job page
  └─ content/linkedin.js  → injects the "Track" pill next to Apply/Save
        │  (re-injects on every in-app navigation — LinkedIn is a SPA)
        ▼  click
     lib/scrape.js  → { url, title, company, location, salary, jd_text } from the DOM
        ▼  chrome.runtime.sendMessage
     background/sw.js  → POST https://applypal.fly.dev/api/queue
        │                Authorization: Bearer <your api key>
        │                body: { ...job, status: "pending", source: "extension" }
        ▼
  Dashboard queue (status "pending") → your /loop auto-generates the resume
```

- **Apply-button detection** is markup-drift resistant: it unions the semantic
  `.jobs-apply-button` class with a broadened accessible-label match (the word
  "apply" anywhere, so it catches LinkedIn's newer `aria-label="LinkedIn Apply
  to …"` SDUI button), then picks the largest visible candidate. The pill is
  inserted out in the action row so a tight button wrapper can't clip it.
- **Auth** lives in `popup/` — the same ApplyPal login card as the dashboard. Login
  and register return your account's `api_key`, which is saved to
  `chrome.storage.local`. The content script never sees the key; only the service
  worker uses it. (An API-key paste path is also available in the popup.)
- **`status: "pending"`** makes the job auto-generate. The scraped `jd_text` still
  rides along so the server's F-1 visa check runs.
- **Dedup** is server-side: re-queuing the same URL returns `409` and the pill shows
  "Already tracked".

## Install (unpacked, for dev)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** on (top right).
3. Click **Load unpacked** and select this repo folder.
4. Click the ApplyPal toolbar icon → sign in with your dashboard username + password
   (or paste your API key).
5. Open any LinkedIn job → click the **Track** pill next to Apply.

The toolbar icon shows a red `!` badge until you sign in, then clears.

## Pill states

| State | Meaning |
|-------|---------|
| **Track** (outlined blue) | ready — click to send |
| **Tracking…** (spinner) | request in flight |
| **✓ Tracked** (green) | landed in your dashboard queue |
| **Already tracked** (green) | server dedup (409) — you'd sent this URL before |
| **Sign in →** (neutral) | not authenticated — click to open the login popup |
| **Failed — retry** (red) | network/server error — click again |

## Debugging

If the pill doesn't appear on some LinkedIn job variant, open that job with
`?applypalDebug=1` in the URL (or run `localStorage.applypalDebug = '1'` once in the
console), then open DevTools. The content script logs `[ApplyPal]` lines showing the
candidates it found, the chosen anchor, and where it inserted the pill.

## Pointing at a different server (dev)

The server URL is hardcoded to `https://applypal.fly.dev` in `background/sw.js` and
`popup/popup.js`. To test against a local dashboard, change `APPLYPAL_SERVER` there,
add your local origin (e.g. `http://localhost:3333/*`) to `host_permissions` in
`manifest.json`, then reload the extension.

## Files

```
manifest.json          MV3 manifest (LinkedIn + applypal.fly.dev host permissions)
lib/scrape.js          LinkedIn DOM → structured job
content/linkedin.js    injects + manages the Track pill (markup-drift resistant)
content/pill.css       pill styling (native LinkedIn artdeco look)
background/sw.js       holds the API key; posts to /api/queue
popup/                 ported ApplyPal login (html/css/js)
icons/                 toolbar + store icons
```
