#!/usr/bin/env node
'use strict';

/**
 * notebooklm-podcast — turn a few links into a NotebookLM "podcast" (Audio
 * Overview) and download the .m4a, by driving YOUR OWN logged-in NotebookLM.
 *
 * Usage:
 *   node src/index.js <link1> [link2] [link3] ...
 *
 * Example:
 *   node src/index.js https://en.wikipedia.org/wiki/Espresso https://youtu.be/xxxx
 *
 * First run opens a Chrome window — sign in to Google once; the login is
 * reused afterward. No API keys. No accounts shared. Everything runs locally.
 */

const fs = require('fs');
const path = require('path');

// Tiny .env loader (no dependency): KEY=VALUE lines, does not override real env vars.
(function loadDotEnv() {
  try {
    const envPath = path.join(process.cwd(), '.env');
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch {
    /* ignore */
  }
})();

const { launch, getOrCreatePage } = require('./browser');
const nlm = require('./notebooklm');

const log = (msg) => console.log(`• ${msg}`);

function parseArgs(argv) {
  const urls = [];
  let out = process.env.OUTPUT_DIR || path.join(process.cwd(), 'output');
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' || a === '-o') {
      out = argv[++i];
    } else if (a === '--help' || a === '-h') {
      return { help: true };
    } else if (/^https?:\/\//i.test(a)) {
      urls.push(a);
    } else {
      console.error(`Ignoring "${a}" — sources must be full http(s) links.`);
    }
  }
  return { urls, out };
}

function usage() {
  console.log(`
notebooklm-podcast — links in, podcast (.m4a) out, via your own NotebookLM.

Usage:
  node src/index.js <link1> [link2] ...

Options:
  --out, -o <dir>   where to save the .m4a (default: ./output)
  --help, -h        show this help

Env (optional, or put in a .env file):
  PROFILE_DIR   Chrome profile folder for the persistent login (default: ./.profile)
  OUTPUT_DIR    default output folder
  HEADLESS      "1" to run headless (NOT recommended — you must sign in once)
  CDP_URL       attach to a Chrome you started with --remote-debugging-port instead
  DEBUG         "1" to dump a screenshot when a NotebookLM selector can't be found
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }
  if (!args.urls.length) {
    usage();
    console.error('\nGive me at least one link to build the podcast from.');
    process.exitCode = 1;
    return;
  }

  const profileDir = process.env.PROFILE_DIR || path.join(process.cwd(), '.profile');
  const headless = process.env.HEADLESS === '1';
  const cdpUrl = process.env.CDP_URL || null;

  log(`${args.urls.length} source link(s); saving to ${args.out}`);
  const { context, browser, attached } = await launch({ profileDir, headless, cdpUrl });

  try {
    const page = await getOrCreatePage(context, 'https://notebooklm.google.com', 'https://notebooklm.google.com/');
    await nlm.openHome(page, log);
    await nlm.createNotebook(page, log);
    const added = await nlm.addSources(page, args.urls, log);
    await nlm.waitForSourcesReady(page, Math.min(added, args.urls.length), log);
    const file = await nlm.generateAudioOverview(page, args.out, log);
    console.log(`\n✅ Done. Your podcast: ${file}\n`);
  } finally {
    // Leave a CDP-attached browser alone (the user owns it); close one we launched.
    if (!attached) {
      await context.close().catch(() => {});
    }
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error(`\n✗ ${err.message}\n`);
  if (process.env.DEBUG) console.error(err.stack);
  process.exitCode = 1;
});
