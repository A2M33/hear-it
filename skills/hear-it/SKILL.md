---
name: hear-it
description: Show what a screen reader user hears on a web page. Walks the page with a virtual screen reader in a real browser, speaks every announcement with the OS voice, and renders an MP4 with the spoken element boxed and captioned, plus a report of what sounded wrong (unnamed buttons and links, images without alt, unlabeled fields, vague "Read more" links, missing h1/main/lang, reading order that jumps). Use when the user asks how a page or component sounds to a screen reader or blind user, wants an accessibility video, asks to "test with a screen reader", "check accessibility", "is this accessible", "a11y check", or wants accessibility checked in CI on pull requests.
---

# hear-it

A checklist says "buttons need names". hear-it lets the user hear the cart icon announced
as just "button", at 0:07, with the icon boxed on screen. That moment convinces people in a
way a lint error does not, and the report tells you exactly which element to fix.

Everything runs locally: Playwright drives Chrome/Edge/Chromium, Guidepup's virtual screen
reader produces the announcements, the OS voice speaks them (Windows SAPI, macOS `say`,
Linux `espeak-ng`), ffmpeg renders the MP4. `$SKILL` below means this skill's folder.

## 1. Find the page

- A dev server is running → use its URL (`http://localhost:5173/checkout`).
- Not running → start it in the background (`npm run dev` or the project's equivalent),
  wait until the URL answers, and stop it when you are done.
- Static output (`dist/index.html`) or a single HTML file → pass the file path.
- A deployed URL → pass it.

Pages behind a login are out of reach unless there is a URL that renders without one (a
Storybook story, a preview route). Say so instead of guessing.

## 2. First run on this machine

If `$SKILL/scripts/node_modules` is missing: `npm ci --prefix "$SKILL/scripts"`.
hear-it uses Playwright's Chromium if installed, else Google Chrome, else Microsoft Edge.
If none starts, run `npx --prefix "$SKILL/scripts" playwright install chromium`.
No ffmpeg → it still writes the report and transcript, just no MP4; tell the user how to
install ffmpeg (winget install ffmpeg / brew install ffmpeg / apt install ffmpeg).

## 3. Run it

```
node "$SKILL/scripts/hear.mjs" <url-or-file> --out hear-it-out
```

- One component or section: `--start "<css selector>"`, for example `--start "form#signup"`
  or `--start "nav"`. Prefer this when the user asks about a specific part: the video stays
  short and to the point.
- Long pages: the walk stops at `--max 300` steps (about 10 minutes of speech). Lower it,
  or use `--start`, rather than producing a video nobody will watch.
- `--no-video` when only the findings matter (fast, a few seconds).
- `--fail-on high|medium|low` sets a non-zero exit code; useful in scripts.

Add `hear-it-out/` to `.gitignore` if the project does not ignore it yet.

## 4. Read the result

Read `hear-it-out/report.json`, not the video. Each finding has `severity`, `title`,
`detail`, `fix`, `selector`, `html` and `at` (step, time stamp, the exact phrase spoken).

Tell the user, most severe first, in this shape:

> **0:07 — the screen reader says only "button".** That's the cart icon in the header
> (`header .icons button.cart`). A blind user hears a button with no idea what it does.
> Fix: `aria-label="Cart"` on the button, `aria-hidden="true"` on the svg.

Then find the element in the source: search for its id, classes, text or the `html`
snippet, and show the actual edit. Do not stop at the generic `fix` text when you can see
the code.

Give the MP4 path and suggest they watch it with sound on, at least the first minute.
Hearing "link, Read more" three times in a row teaches more than the report.

## 5. Fix and prove it

Offer to apply the fixes. After fixing, run hear-it again with the same arguments and
report the before/after counts, and the new phrase for each fixed element ("button" →
"button, Cart"). If the user wants a demo clip, keep both videos.

## What the checks mean

See `references/checks.md` for every rule, why it matters to a screen reader user, and
false positives to watch for. Severity: high = the user cannot tell what something is or
does; medium = they can work it out, slowly; low = friction.

## Limits — say these when relevant, do not oversell

- The virtual screen reader approximates NVDA/JAWS/VoiceOver browse mode (reading with
  the arrow keys). Real screen readers differ in wording and verbosity. It is a fast first
  pass, not a replacement for a test with a real screen reader.
- It reads the page as loaded. Menus that open on click, modals, and errors that appear
  after submitting a form are not covered unless the URL already shows that state.
- Colour contrast, focus visibility and keyboard traps are not checked. Recommend axe or
  Lighthouse for those.
- Passing these checks does not mean WCAG conformance. Never claim it does.

## CI

To run hear-it on every pull request and attach the video to the run, read
`references/ci.md`.
