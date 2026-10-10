// Single source of truth for the ApplyPal server URL.
// Imported by background/sw.js and popup/popup.js.
// Content scripts (lib/scrape.js) cannot use ES modules and keep their own copy.
export const APPLYPAL_SERVER = 'https://applypal.fly.dev';
