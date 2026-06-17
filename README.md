# 🎙️ notebooklm-podcast

**Links in, podcast out.** Hand this tool a few links about any topic and it drives
[Google NotebookLM](https://notebooklm.google.com) to build an **Audio Overview** — the
two-host "podcast" NotebookLM is famous for — and downloads the `.m4a` automatically.

- ✅ Runs against **your own** logged-in NotebookLM — you sign in once, in a real browser window.
- ✅ **No API keys, no accounts, nothing to pay.** It just clicks the buttons you'd click yourself.
- ✅ Everything runs **locally** on your machine.

> Free & open source, from the team at **[Golden Maple Group](https://goldenmaplegroup.com)**.

---

## What it does

```
your links  ──►  new NotebookLM notebook  ──►  Audio Overview  ──►  ./output/your-podcast.m4a
```

You give it web articles and/or YouTube links. It creates a fresh notebook, adds them as
sources, waits for NotebookLM to generate the audio overview (usually 5–15 minutes), and
saves the finished podcast to a folder. That's it.

## Requirements

- **Node.js 18+**
- **Google Chrome** installed (recommended — Google is friendlier to sign-in there). If you
  don't have Chrome, the tool falls back to Playwright's bundled Chromium.
- A **Google account** with access to NotebookLM (free).

## Install

```bash
git clone https://github.com/yorkisestevez/notebooklm-podcast.git
cd notebooklm-podcast
npm install
npx playwright install chromium   # one-time browser download
```

## Use it

```bash
node src/index.js <link1> [link2] [link3] ...
```

**Example:**

```bash
node src/index.js \
  https://en.wikipedia.org/wiki/Espresso \
  https://www.youtube.com/watch?v=someVideoId
```

- **First run:** a Chrome window opens. Sign in to Google / NotebookLM in that window —
  you only do this once; the login is remembered for next time.
- When it finishes you'll see: `✅ Done. Your podcast: ./output/<name>.m4a`

## Options

| Flag / env | What it does | Default |
|---|---|---|
| `--out, -o <dir>` | where to save the `.m4a` | `./output` |
| `PROFILE_DIR` | folder holding your one-time login | `./.profile` |
| `OUTPUT_DIR` | default output folder | `./output` |
| `HEADLESS` | `1` runs with no window (not recommended) | `0` |
| `CDP_URL` | attach to a Chrome you started yourself (see below) | — |
| `DEBUG` | `1` saves a screenshot if a button can't be found | `0` |

Copy `env.example` to `.env` to set any of these permanently. (Everything is optional —
the tool works with no config at all.)

## How it works

NotebookLM has no public API for audio overviews, so this tool uses
[Playwright](https://playwright.dev) to drive a real browser the way you would by hand:
open NotebookLM, create a notebook, paste your links into the **Websites** source type,
wait for processing, click **Audio Overview**, and download the result. Your login lives in
a local Chrome profile folder — the tool never sees or stores your password.

## Troubleshooting

- **Google sign-in won't stick / says "this browser may not be secure":** start your own
  Chrome with remote debugging and attach to it instead —
  ```bash
  # Windows
  "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222
  # macOS
  /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222
  ```
  then run with `CDP_URL=http://127.0.0.1:9222 node src/index.js <links>`.
- **"Could not find the … button":** Google occasionally changes the NotebookLM UI, which
  can move the buttons this tool looks for. Run again with `DEBUG=1` to drop a screenshot in
  `./debug/`, and please [open an issue or PR](https://github.com/yorkisestevez/notebooklm-podcast/issues)
  with what you saw — selector fixes are quick.
- **It's been a while:** audio overviews genuinely take 5–15 minutes to render. The tool
  prints a heartbeat while it waits.

## Privacy & safety

- Runs entirely on your machine, against your own NotebookLM session.
- Never asks for or stores your password — you log in yourself in the browser window.
- No API keys, no telemetry, no data sent anywhere.
- The `.profile/` folder holds your Google login — it's git-ignored; **never commit it.**
- This tool just automates clicks you could do manually. Use it for your own content and
  within [NotebookLM's terms of service](https://notebooklm.google.com).

## License

[MIT](./LICENSE) — do whatever you like with it.

---

<sub>Built by **[Golden Maple Group](https://goldenmaplegroup.com)** — we install AI that
actually runs inside small businesses. If a "text a topic, get a podcast" button sounds
useful for your business, come say hi.</sub>
