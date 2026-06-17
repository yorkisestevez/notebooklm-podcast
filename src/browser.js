'use strict';

/**
 * browser.js — launch (or attach to) a real Chrome/Chromium that Playwright
 * can drive, using a PERSISTENT profile so you only sign in to Google once.
 *
 * Two modes:
 *   - default: launch a persistent Chrome window with its own profile folder
 *     (./.profile by default). You sign in there once; the login sticks.
 *   - CDP attach (advanced): if CDP_URL is set, attach to a Chrome you started
 *     yourself with --remote-debugging-port. Useful if Google's sign-in balks
 *     at the launched profile.
 *
 * It never reads or stores your password — you log in yourself in the window.
 */

const { chromium } = require('playwright');

async function launch({ profileDir, headless = false, cdpUrl = null }) {
  // Advanced: attach to an already-running Chrome via CDP.
  if (cdpUrl) {
    const browser = await chromium.connectOverCDP(cdpUrl, { timeout: 10000 });
    const context = browser.contexts()[0] || (await browser.newContext({ acceptDownloads: true }));
    return { context, browser, attached: true };
  }

  // Default: a persistent context with its own profile. Prefer the user's real
  // Chrome (channel: 'chrome') because Google is less likely to block sign-in
  // there; fall back to Playwright's bundled Chromium if Chrome isn't found.
  const opts = {
    headless,
    acceptDownloads: true,
    viewport: null,
    args: ['--start-maximized'],
  };
  let context;
  try {
    context = await chromium.launchPersistentContext(profileDir, { ...opts, channel: 'chrome' });
  } catch {
    context = await chromium.launchPersistentContext(profileDir, opts);
  }
  return { context, browser: null, attached: false };
}

/** Return an existing tab whose URL starts with urlPrefix, else open a new one. */
async function getOrCreatePage(context, urlPrefix, navigateUrl) {
  for (const page of context.pages()) {
    if (page.url().startsWith(urlPrefix)) {
      try {
        await page.bringToFront();
      } catch {
        /* non-fatal */
      }
      return page;
    }
  }
  const page = await context.newPage();
  await page.goto(navigateUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return page;
}

module.exports = { launch, getOrCreatePage };
