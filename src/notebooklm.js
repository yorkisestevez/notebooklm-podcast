'use strict';

/**
 * notebooklm.js — Drive Google NotebookLM with Playwright to turn a set of
 * web/YouTube links into an Audio Overview (a two-host "podcast"), then
 * download the .m4a.
 *
 * It runs against YOUR OWN logged-in NotebookLM in a real browser window —
 * no API keys, no accounts handed to anyone. You sign in once; the session
 * is reused after that.
 *
 * NotebookLM's UI is built from Material web components with shifting class
 * names, so we locate elements by text / aria-label with several fallbacks.
 * Expect occasional selector drift when Google ships UI changes — see the
 * troubleshooting section of the README.
 */

const path = require('path');
const fs = require('fs');

const NLM_HOME = 'https://notebooklm.google.com/';

/** Write a debug screenshot + JSON dump when DEBUG=1, so selector drift is diagnosable. */
async function debugDump(page, label, extra) {
  if (!process.env.DEBUG) return null;
  try {
    const dir = path.join(process.cwd(), 'debug');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = `${label}-${Date.now()}`;
    await page.screenshot({ path: path.join(dir, `${stamp}.png`), fullPage: true });
    if (extra) fs.writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(extra, null, 2));
    return stamp;
  } catch {
    return null;
  }
}

function isLoggedIn(page) {
  // The Google sign-in URL carries `continue=https://notebooklm.google.com/...`,
  // so a substring check would false-positive. Check the hostname strictly.
  let u;
  try {
    u = new URL(page.url());
  } catch {
    return false;
  }
  return (
    u.hostname === 'notebooklm.google.com' &&
    !u.pathname.startsWith('/signin') &&
    !u.pathname.startsWith('/auth')
  );
}

/** Open NotebookLM. If not signed in, wait (up to 5 min) for the user to log in. */
async function openHome(page, log) {
  log('opening NotebookLM…');
  await page.goto(NLM_HOME, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2000); // let Google's auth redirects resolve

  if (!isLoggedIn(page)) {
    log('sign in to Google in the browser window that just opened — waiting up to 5 minutes…');
    const start = Date.now();
    while (Date.now() - start < 300000) {
      await page.waitForTimeout(3000);
      if (isLoggedIn(page)) {
        log('signed in — continuing.');
        await page.waitForTimeout(2000);
        return page;
      }
    }
    throw new Error('Google sign-in timed out after 5 minutes. Run the command again once you are signed in.');
  }
  return page;
}

/** Create a fresh notebook. Returns its URL. */
async function createNotebook(page, log) {
  log('creating a fresh notebook…');
  if (!page.url().match(/notebooklm\.google\.com\/?$/)) {
    await page.goto(NLM_HOME, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
  }

  const candidates = [
    'button[aria-label="Create new notebook" i]',
    'button[aria-label*="Create new" i]',
    'button[aria-label*="New notebook" i]',
    'button:has-text("Create new")',
    'button:has-text("New notebook")',
    '[data-testid="create-new-notebook"]',
    'div[role="button"]:has-text("Create new")',
    'mat-card-content:has-text("Create new")',
    'button[class*="create"]',
    'button[aria-label*="Add" i]:has(mat-icon)',
  ];
  let clicked = false;
  for (const sel of candidates) {
    try {
      const el = await page.$(sel);
      if (el && (await el.isVisible())) {
        await el.click({ timeout: 5000 });
        clicked = true;
        break;
      }
    } catch {
      /* try the next selector */
    }
  }
  if (!clicked) {
    await debugDump(page, 'no-create-button');
    throw new Error('Could not find the "Create new notebook" button (NotebookLM UI may have changed — run with DEBUG=1 for a screenshot).');
  }

  // NotebookLM briefly shows /notebook/creating before the real id resolves.
  // A real id contains a digit or is at least 16 chars (UUIDs are 36).
  try {
    await page.waitForURL(
      (url) => {
        const m = String(url).match(/\/notebook\/([^/?#]+)/i);
        if (!m) return false;
        const id = m[1].toLowerCase();
        if (id === 'creating' || id === 'loading' || id === 'new') return false;
        return /\d/.test(id) || id.length >= 16;
      },
      { timeout: 60000 },
    );
  } catch {
    throw new Error('Created a notebook but its URL never resolved (stuck on the loading state).');
  }

  const notebookUrl = page.url().split('?')[0];
  log(`notebook created: ${notebookUrl}`);
  return notebookUrl;
}

/**
 * Add web / YouTube links as sources. NotebookLM's "Websites" source type
 * accepts both. Returns the number of links submitted.
 */
async function addSources(page, urls, log) {
  if (!urls || !urls.length) return 0;

  try {
    // 1. Make sure the source picker is open.
    log(`opening the source picker for ${urls.length} link(s)…`);
    const pickerOpen = await page.evaluate(() => {
      const heads = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')];
      return heads.some((h) => /add sources?|choose.*source/i.test(h.textContent || ''));
    });
    if (!pickerOpen) {
      for (const sel of [
        'button[aria-label*="Add source" i]',
        'button[aria-label*="Add" i]:has(mat-icon)',
        'button:has-text("Add source")',
        'button:has-text("+ Add")',
      ]) {
        const el = await page.$(sel);
        if (el && (await el.isVisible())) {
          await el.click().catch(() => {});
          break;
        }
      }
      await page.waitForTimeout(1200);
    }

    // 2. Click the "Websites" source type (the only one that accepts URLs / YouTube).
    log('selecting the "Websites" source type…');
    let websitesBtn = null;
    for (const sel of [
      'button[aria-label*="Websites" i]',
      'button:has-text("Websites")',
      'div[role="button"]:has-text("Websites")',
    ]) {
      const el = await page.$(sel).catch(() => null);
      if (el && (await el.isVisible().catch(() => false))) {
        websitesBtn = el;
        break;
      }
    }
    if (!websitesBtn) {
      const handle = await page.evaluateHandle(() => {
        const dialog = document.querySelector('[role="dialog"], mat-dialog-container') || document.body;
        for (const b of dialog.querySelectorAll('button, [role="button"]')) {
          const html = (b.innerHTML || '').toLowerCase();
          const txt = (b.textContent || '').toLowerCase();
          if (txt.includes('website') || (html.includes('link') && html.includes('youtube'))) return b;
        }
        return null;
      });
      const el = handle.asElement();
      if (el) websitesBtn = el;
    }
    if (!websitesBtn) {
      await debugDump(page, 'no-websites-option');
      throw new Error('Could not find the "Websites" source option (run with DEBUG=1 for a screenshot).');
    }
    await websitesBtn.click().catch(() => {});
    await page.waitForTimeout(900);

    // 3. Paste all links at once into the multi-line box.
    log(`pasting ${urls.length} link(s)…`);
    let textbox = null;
    for (const sel of [
      'textarea[placeholder="Paste any links" i]',
      'textarea[placeholder*="Paste" i]',
      'textarea[aria-label="Enter URLs" i]',
      'textarea[aria-label*="URL" i]',
      'textarea',
      'input[type="text"][placeholder*="Paste" i]',
      'input[placeholder*="URL" i]',
    ]) {
      const el = await page.$(sel).catch(() => null);
      if (el && (await el.isVisible().catch(() => false))) {
        textbox = el;
        break;
      }
    }
    if (!textbox) {
      await debugDump(page, 'no-url-textbox');
      throw new Error('Could not find the link textbox after selecting "Websites".');
    }
    await textbox.click().catch(() => {});
    await textbox.fill(urls.join('\n')).catch(async () => {
      for (const u of urls) await textbox.type(u + '\n');
    });
    await page.waitForTimeout(600);

    // 4. Click Insert (enabled once a valid URL is present).
    log('submitting the links…');
    const insertClicked = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"], mat-dialog-container');
      if (!dialog) return false;
      const buttons = [...dialog.querySelectorAll('button[type="button"], button')];
      const named = buttons.find((b) => /insert|^add$/i.test((b.textContent || '').trim()) && !b.disabled);
      if (named) {
        named.click();
        return true;
      }
      const enabled = buttons.filter((b) => !b.disabled && b.offsetParent !== null);
      if (enabled.length) {
        enabled[enabled.length - 1].click();
        return true;
      }
      return false;
    });
    if (!insertClicked) {
      throw new Error('The Insert button never became clickable — at least one link may be invalid.');
    }

    // 5. Verify by positive signals: a "(N)" source-count badge, an auto-generated
    //    title, or visible source rows. NotebookLM keeps hidden background dialogs
    //    in the DOM, so "dialog closed" is not a reliable success check.
    log('verifying the sources landed…');
    await page.waitForTimeout(5000);
    const t0 = Date.now();
    let state = null;
    while (Date.now() - t0 < 35000) {
      state = await page.evaluate(() => {
        const allText = document.body.innerText || '';
        const counts = (allText.match(/\(\s*(\d+)\s*\)/g) || [])
          .map((s) => parseInt(s.replace(/[^\d]/g, ''), 10))
          .filter((n) => n >= 1 && n <= 50);
        const maxCount = counts.length ? Math.max(...counts) : 0;
        const titles = [
          document.title.replace(/\s*-\s*NotebookLM$/i, ''),
          document.querySelector('h1')?.textContent,
          document.querySelector('[aria-label*="notebook title" i]')?.textContent,
        ]
          .map((s) => (s || '').trim())
          .filter(Boolean);
        const PLACEHOLDER = /^(untitled|new notebook|notebooklm|loading|creating|let'?s\s+start|start\s+your\s+notebook|select\s+sources|add\s+a\s+source)/i;
        const realTitle = titles.find((t) => t.length >= 5 && !PLACEHOLDER.test(t)) || null;
        const emptyState = /let'?s\s+start|drop\s+sources|add\s+sources?\s+to\s+begin|select\s+sources/i.test(allText);
        return { maxCount, realTitle, emptyState };
      });
      if (state.maxCount >= 1 || (state.realTitle && !state.emptyState)) break;
      await page.waitForTimeout(2000);
    }

    if (state && (state.maxCount >= 1 || (state.realTitle && !state.emptyState))) {
      log(`sources accepted (count=${state.maxCount}${state.realTitle ? `, title="${state.realTitle.slice(0, 50)}"` : ''}).`);
      return urls.length;
    }
    await debugDump(page, 'no-source-signal', state);
    log('warning: no clear "sources added" signal after 35s — continuing anyway (run with DEBUG=1 to inspect).');
    return urls.length;
  } catch (err) {
    log(`source-add error: ${err.message}`);
    throw err;
  }
}

/**
 * Wait until NotebookLM finishes processing the sources. Ready = the title is
 * auto-generated from the sources (no longer a placeholder), no spinners are
 * visible, and the source-count badge reaches the expected count.
 */
async function waitForSourcesReady(page, expectedCount, log, timeoutMs = 900000) {
  const t0 = Date.now();
  let lastSpinners = -1;
  let lastTitle = '';
  const PLACEHOLDER = /^(untitled|new notebook|notebooklm|loading|creating|let'?s\s+start|start\s+your\s+notebook)/i;

  while (Date.now() - t0 < timeoutMs) {
    const state = await page.evaluate(() => {
      const spinnerCount = document.querySelectorAll(
        'mat-progress-spinner, mat-spinner, [role="progressbar"], .spinner, [aria-label*="processing" i], [aria-label*="loading" i]',
      ).length;
      const title = (document.title.replace(/\s*-\s*NotebookLM$/i, '') || document.querySelector('h1')?.textContent || '').trim();
      const counts = ((document.body.innerText || '').match(/\(\s*(\d+)\s*\)/g) || [])
        .map((s) => parseInt(s.replace(/[^\d]/g, ''), 10))
        .filter((n) => n >= 1 && n <= 50);
      return { spinnerCount, title, badgeMax: counts.length ? Math.max(...counts) : 0 };
    });

    const titleIsReal = state.title.length >= 5 && !PLACEHOLDER.test(state.title);
    if (state.spinnerCount !== lastSpinners || state.title !== lastTitle) {
      const elapsed = Math.round((Date.now() - t0) / 1000);
      log(`processing sources… (spinners=${state.spinnerCount}, ${elapsed}s)`);
      lastSpinners = state.spinnerCount;
      lastTitle = state.title;
    }
    if (titleIsReal && state.spinnerCount === 0 && state.badgeMax >= expectedCount) {
      log(`sources ready — "${state.title.slice(0, 60)}".`);
      return true;
    }
    await page.waitForTimeout(8000);
  }
  throw new Error(`Source processing timed out after ${timeoutMs / 1000}s.`);
}

/**
 * Generate the default Audio Overview and download the .m4a.
 * Returns the absolute path of the saved file.
 */
async function generateAudioOverview(page, downloadDir, log, timeoutMs = 1200000) {
  log('generating the audio overview…');

  // A) Open the Studio panel (Sources / Chat / Studio tabs).
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('button, [role="tab"], a')].find(
      (t) => /^studio$/i.test((t.textContent || '').trim()),
    );
    if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
  });
  await page.waitForTimeout(1500);

  // B) Click the Audio Overview card.
  const clicked = await page.evaluate(() => {
    const chevron = document.querySelector('button[aria-label="Customize Audio Overview" i]');
    if (chevron) {
      let node = chevron;
      for (let i = 0; i < 5 && node && node.parentElement; i++) {
        node = node.parentElement;
        if (/^audio overview/i.test((node.textContent || '').trim()) && node.offsetParent !== null) {
          const target =
            node.querySelector('[role="button"]') ||
            node.querySelector('button:not([aria-label*="Customize" i])') ||
            node;
          target.click();
          return 'card';
        }
      }
    }
    const btn = document.querySelector('button[aria-label="Audio Overview" i]');
    if (btn && !btn.disabled) {
      btn.click();
      return 'aria-label';
    }
    const card = [...document.querySelectorAll('button, [role="button"], div, span')].find((el) => {
      if (el.offsetParent === null) return false;
      return /^audio overview$/i.test((el.textContent || '').trim().split(/\n/)[0].trim());
    });
    if (card) {
      card.click();
      return 'text';
    }
    return null;
  });
  if (!clicked) {
    await debugDump(page, 'no-audio-button');
    throw new Error('Could not find the "Audio Overview" card in the Studio panel (run with DEBUG=1 for a screenshot).');
  }
  log(`audio overview requested — this usually takes 5–15 minutes…`);

  // C) Wait for the render to finish.
  const t0 = Date.now();
  let lastTick = -60;
  while (Date.now() - t0 < timeoutMs) {
    const state = await page.evaluate(() => {
      const bodyText = (document.body.innerText || '').toLowerCase();
      const stillGenerating = /generating audio overview|come back in/i.test(bodyText);
      const downloadBtn = document.querySelector('button[aria-label*="Download" i], a[download]');
      const menuDownload = [...document.querySelectorAll('[role="menuitem"], button')].find((el) =>
        /^download$/i.test((el.textContent || '').trim()),
      );
      return { stillGenerating, hasDownload: !!(downloadBtn || menuDownload) };
    });
    if (state.hasDownload && !state.stillGenerating) break;
    const elapsed = Math.round((Date.now() - t0) / 1000);
    if (elapsed - lastTick >= 60) {
      log(`still rendering… ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')} elapsed`);
      lastTick = elapsed;
    }
    await page.waitForTimeout(8000);
  }

  // D) Open the audio card's "More" (3-dot) menu, then click Download.
  fs.mkdirSync(downloadDir, { recursive: true });
  log('audio ready — downloading…');
  const openedMenu = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const play = buttons.find((b) => (b.getAttribute('aria-label') || '').toLowerCase() === 'play');
    let more;
    if (play) {
      const pr = play.getBoundingClientRect();
      more = buttons
        .filter((b) => (b.getAttribute('aria-label') || '').toLowerCase() === 'more')
        .sort((a, b) => {
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          return Math.hypot(ar.x - pr.x, ar.y - pr.y) - Math.hypot(br.x - pr.x, br.y - pr.y);
        })[0];
    } else {
      more = buttons.find((b) => (b.getAttribute('aria-label') || '').toLowerCase() === 'more');
    }
    if (more) {
      more.click();
      return true;
    }
    return false;
  });

  if (openedMenu) {
    await page.waitForTimeout(800);
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      page.evaluate(() => {
        const dl = [...document.querySelectorAll('[role="menuitem"], button')].find((el) =>
          /^download$/i.test((el.textContent || '').trim()),
        );
        if (dl) dl.click();
      }),
    ]);
    const filePath = path.join(downloadDir, download.suggestedFilename());
    await download.saveAs(filePath);
    log(`saved: ${filePath}`);
    return filePath;
  }

  // Fallback: a directly-visible Download control.
  const directBtn = await page.$('button[aria-label*="Download" i], a[download]');
  if (!directBtn) {
    await debugDump(page, 'no-download-button');
    throw new Error('Audio rendered but no Download control was found (run with DEBUG=1 for a screenshot).');
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    directBtn.click(),
  ]);
  const filePath = path.join(downloadDir, download.suggestedFilename());
  await download.saveAs(filePath);
  log(`saved: ${filePath}`);
  return filePath;
}

module.exports = { openHome, createNotebook, addSources, waitForSourcesReady, generateAudioOverview };
