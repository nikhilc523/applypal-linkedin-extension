// linkedin.js — injects the "Track" pill next to Apply/Save on a LinkedIn job
// and, on click, ships the scraped job to the ApplyPal dashboard via the
// background service worker (which holds the API key).
//
// LinkedIn is a single-page app: navigating between jobs swaps the detail pane
// without a full reload, so we watch the DOM and re-inject whenever the button
// row appears for a new job.

(() => {
  // Guard against double-injection: after an extension reload, an orphaned copy
  // of this script may still be running in the page alongside the fresh one.
  if (window.__applypalInjected) return;
  window.__applypalInjected = true;

  const { scrapeJob, jobId } = window.__applypalScrape;
  const PILL_ID = 'applypal-queue-pill';

  // Debug switch: visit a job with ?applypalDebug=1 (or run
  // localStorage.applypalDebug = '1' once) to log candidate detection to the
  // console. Lets us diagnose markup drift on a real logged-in LinkedIn without
  // guessing. No-ops otherwise.
  const DEBUG = (() => {
    try {
      return /[?&]applypalDebug/.test(location.search) ||
        localStorage.getItem('applypalDebug') === '1';
    } catch { return false; }
  })();
  const dbg = (...a) => { if (DEBUG) console.log('[ApplyPal]', ...a); };

  // True only while our extension context is alive. After a reload the old
  // content script is orphaned and chrome.runtime.id becomes undefined; touching
  // chrome APIs then throws. We check this before any chrome.* call and stop.
  const contextAlive = () => {
    try { return Boolean(chrome.runtime && chrome.runtime.id); }
    catch { return false; }
  };

  // The action row holding Apply + Save. Selectors span both the standalone
  // job page and the search/collections detail pane.
  //
  // LinkedIn renames its hashed classes constantly, so we detect the Apply CTA by
  // TWO stable signals and union them:
  //   1. The semantic class `jobs-apply-button` (kept across markup revisions,
  //      unlike the random hashed classes).
  //   2. The accessible label. Modern variants read "LinkedIn Apply to <role> at
  //      <company>" (starts with "LinkedIn", NOT "Apply"), and some drop the
  //      literal "Easy Apply" text entirely — so we match the word "apply"
  //      ANYWHERE, not anchored at the start, while excluding applicant/applied/
  //      application ("1,000 applicants", the "Applied" badge, etc.).
  // Then we pick the LARGEST VISIBLE candidate: the detail-pane CTA is full size,
  // while the left results list's affordances are small or scrolled off-screen.
  const APPLY_LABEL = /\bapply\b/i;
  const APPLY_NEGATIVE = /\b(applicant|applicants|applied|application|applications)\b/i;

  function looksLikeApply(el) {
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim();
    if (!label) return false;
    return APPLY_LABEL.test(label) && !APPLY_NEGATIVE.test(label);
  }

  function findApplyAnchor() {
    const candidates = new Set();

    // Signal 1: semantic class (button element or nested; normalize to the button).
    document
      .querySelectorAll('.jobs-apply-button, [class*="jobs-apply-button"]')
      .forEach((el) => candidates.add(el.closest('button, a') || el));

    // Signal 2: accessible label on any button/anchor.
    document.querySelectorAll('button, a').forEach((el) => {
      if (looksLikeApply(el)) candidates.add(el);
    });

    if (!candidates.size) {
      dbg('no Apply candidates found');
      return null;
    }

    let best = null;
    let bestArea = 0;
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue; // hidden / off-screen
      const area = r.width * r.height;
      if (area > bestArea) {
        best = el;
        bestArea = area;
      }
    }
    const chosen = best || [...candidates][0];
    dbg('candidates:', candidates.size, 'chosen:', chosen, 'area:', bestArea);
    return chosen;
  }

  // Where to drop the pill: LinkedIn wraps the Apply <button> in a tight,
  // width-fitted container that can clip an inline sibling. So we insert the pill
  // after the anchor's outermost wrapper that still sits inside the action row —
  // i.e. climb while the parent hugs the button's width, then inject as a sibling
  // of that wrapper (out in the flex row, next to Save).
  function insertionTarget(anchor) {
    let node = anchor;
    let parent = node.parentElement;
    // Climb through wrappers that are barely wider than the button (pure wrappers),
    // but stop before we reach a wide action-row container.
    for (let i = 0; i < 3 && parent; i++) {
      const nr = node.getBoundingClientRect();
      const pr = parent.getBoundingClientRect();
      // Parent is a real row (holds Save etc.) once it's clearly wider than node.
      if (pr.width > nr.width + 40) break;
      node = parent;
      parent = node.parentElement;
    }
    return node;
  }

  function setState(pill, state, label) {
    pill.dataset.state = state;
    pill.querySelector('.applypal-pill__label').textContent = label;
    // Disable during in-flight / terminal states so it can't double-fire.
    pill.classList.toggle('is-busy', state === 'loading');
    pill.disabled = state === 'loading';
  }

  function buildPill() {
    const pill = document.createElement('button');
    pill.id = PILL_ID;
    pill.type = 'button';
    pill.className = 'applypal-pill';
    // Spinner shows only in the loading state (CSS); label carries the text.
    pill.innerHTML =
      '<span class="applypal-pill__spinner" aria-hidden="true"></span>' +
      '<span class="applypal-pill__label">Track</span>';
    pill.addEventListener('click', onClick);
    return pill;
  }

  async function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const pill = e.currentTarget;
    if (pill.dataset.state === 'loading') return;

    if (!contextAlive()) {
      setState(pill, 'error', 'Reload page');
      return;
    }

    // In the signed-out state the pill becomes a "sign in" affordance: ask the
    // service worker to open the popup (Chrome only allows this from a gesture).
    if (pill.dataset.state === 'signin') {
      chrome.runtime.sendMessage({ type: 'OPEN_POPUP' });
      return;
    }

    const job = scrapeJob();
    if (!job) {
      setState(pill, 'error', "Couldn't read job");
      return;
    }

    setState(pill, 'loading', 'Tracking…');
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'QUEUE_JOB', job });
      if (resp?.ok) {
        setState(pill, 'done', '✓ Tracked');
      } else if (resp?.status === 401) {
        setState(pill, 'signin', 'Sign in →');
      } else if (resp?.status === 409) {
        setState(pill, 'done', 'Already tracked');
      } else {
        setState(pill, 'error', resp?.error || 'Failed — retry');
      }
    } catch (err) {
      // Service worker asleep / messaging failed.
      setState(pill, 'error', 'Failed — retry');
    }
  }

  // Insert (or move) the pill immediately after the Apply button. Tracks the job
  // id so a pane swap resets the pill back to its default "Track" state.
  let lastJobId = null;
  function ensurePill() {
    const anchor = findApplyAnchor();
    if (!anchor) return;

    const id = jobId();
    let pill = document.getElementById(PILL_ID);

    if (pill && id !== lastJobId) {
      // New job in the pane — reset the pill.
      setState(pill, 'idle', 'Track');
    }
    lastJobId = id;

    if (!pill) {
      pill = buildPill();
      setState(pill, 'idle', 'Track');
    }
    // Sit right after Apply (between Apply and Save), out in the action row so a
    // tight button wrapper can't clip it. Only move if not already there.
    const target = insertionTarget(anchor);
    if (target.nextElementSibling !== pill) {
      target.insertAdjacentElement('afterend', pill);
      dbg('pill inserted after', target);
    }
  }

  // Debounced observer: LinkedIn mutates the DOM constantly; coalesce bursts.
  let raf = 0;
  const observer = new MutationObserver(() => {
    // If our extension was reloaded, stop this orphaned script cleanly instead
    // of running forever in the page.
    if (!contextAlive()) {
      observer.disconnect();
      document.getElementById(PILL_ID)?.remove();
      return;
    }
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      ensurePill();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // First paint + SPA history navigations (pushState doesn't fire popstate).
  ensurePill();
  window.addEventListener('popstate', ensurePill);
})();
