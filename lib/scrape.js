// scrape.js — LinkedIn job DOM → structured job for POST /api/queue.
// Loaded before content/linkedin.js, so both share the content-script global
// scope. LinkedIn's markup drifts, so every selector has fallbacks and we never
// throw — a missing field just comes back null and the server fills what it can.

// The one place the whole extension points at. Keep in sync with popup/sw.
const APPLYPAL_SERVER = 'https://applypal.fly.dev';

// LinkedIn renders two very different job surfaces:
//   /jobs/view/<id>              — the standalone job page
//   /jobs/search|collections/... — the split list+detail pane (detail on the right)
// The detail pane is what we scrape in both cases.

function text(el) {
  return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
}

function firstText(selectors, root = document) {
  for (const sel of selectors) {
    const el = root.querySelector(sel);
    const t = text(el);
    if (t) return t;
  }
  return null;
}

// The active job id: prefer the ?currentJobId= param (search/collections panes),
// then the /jobs/view/<id> path, then a data attribute on the detail card.
function jobId() {
  const url = new URL(location.href);
  const q = url.searchParams.get('currentJobId');
  if (q) return q;
  const m = url.pathname.match(/\/jobs\/view\/(\d+)/);
  if (m) return m[1];
  const card = document.querySelector('.jobs-details__main-content [data-job-id], [data-job-id]');
  return card?.getAttribute('data-job-id') || null;
}

// Canonical, share-safe URL — strips the noisy search params so the dashboard
// dedup key is stable regardless of how you got to the posting.
function canonicalUrl(id) {
  return id ? `https://www.linkedin.com/jobs/view/${id}/` : location.href.split('?')[0];
}

// LinkedIn now ships fully OBFUSCATED class names (e.g. "_49700731"), so class
// selectors are useless. We scrape by stable hrefs and content patterns instead.

// The job title is the link that points at the current job's /jobs/view/<id>.
function scrapeTitle() {
  const id = jobId();
  if (id) {
    const link = document.querySelector(`a[href*="/jobs/view/${id}"]`);
    const t = text(link);
    if (t) return t;
  }
  return firstText([
    'a[href*="/jobs/view/"]',
    '[class*="job-title"] a',
    '[class*="job-title"]',
    'h1',
  ]);
}

// The company is the first link to a /company/ page in the top card.
function scrapeCompany() {
  return firstText([
    'a[href*="/company/"]',
    '[class*="company-name"] a',
    '[class*="company-name"]',
  ]);
}

// No stable hook for location, so scan short text nodes for a "City, ST" (or
// "City, Country") shape, or a bare "Remote". First match near the top wins.
function scrapeLocation() {
  for (const el of document.querySelectorAll('span, li, div')) {
    const t = (el.childElementCount === 0 ? el.textContent : '').trim();
    if (!t || t.length > 60) continue;
    if (/^[A-Za-z][A-Za-z .'-]+,\s*([A-Z]{2}|[A-Za-z]{3,})$/.test(t)) return t;
    if (/^Remote$/i.test(t)) return 'Remote';
  }
  return null;
}

// Salary appears as text like "$125K/yr - $180K/yr". Scan leaf elements for a
// dollar amount with a pay-period or K suffix.
function scrapeSalary() {
  for (const el of document.querySelectorAll('span, a, li, div')) {
    if (el.childElementCount > 0) continue; // leaf nodes only
    const t = el.textContent.trim();
    if (t.length > 40) continue;
    if (/\$\s?\d[\d,]*K?(\s*\/\s*(yr|hr|year|hour))?/i.test(t) && /\d/.test(t)) return t;
  }
  return null;
}

function scrapeDescription() {
  const el =
    document.querySelector('#job-details') ||
    document.querySelector('[class*="jobs-description-content"]') ||
    document.querySelector('[class*="jobs-description__content"]') ||
    document.querySelector('[class*="jobs-box__html-content"]') ||
    document.querySelector('article[class*="description"]') ||
    document.querySelector('[class*="jobs-description"]');
  if (!el) return null;
  // innerText preserves the line breaks LinkedIn renders via <br>/<li>, which
  // matters for the server's F-1 visa keyword scan.
  const t = (el.innerText || el.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  return t || null;
}

// Assemble the payload. Returns null only if there is no identifiable job at all.
function scrapeJob() {
  const id = jobId();
  const title = scrapeTitle();
  if (!id && !title) return null;
  return {
    url: canonicalUrl(id),
    title,
    company: scrapeCompany(),
    location: scrapeLocation(),
    salary: scrapeSalary(),
    jd_text: scrapeDescription(),
  };
}

// Expose to content/linkedin.js (same isolated world).
window.__applypalScrape = { scrapeJob, jobId, APPLYPAL_SERVER };
