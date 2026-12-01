# hear-it

![A frame from a hear-it video: the cart icon in a shop header is boxed in red, and the caption reads "button" with the label "Button has no name"](assets/cart-button.png)

*Frame 8 of the video hear-it rendered for [tests/fixtures/shop.html](tests/fixtures/shop.html). The screen reader reaches the cart icon and says only "button".*

A Claude Code skill that lets you hear a web page the way a blind user does.

Ask Claude "how does the checkout page sound to a screen reader?" and you get an MP4. The video walks the page in reading order, boxes each element on screen as the screen reader reaches it, shows the announcement as a caption and speaks it out loud. Claude also reads the report, tells you which elements sounded wrong, finds them in your code and offers the fix.

```
hear-it: Lumen Lamps
  32 steps, 0:52 of speech; problems: 3 high, 4 medium, 2 low
  [HIGH] Button has no name @ 0:07  body > header > div.icons:nth-of-type(2) > button.cart
  [HIGH] Image has no text alternative @ 0:17  body > div.cards:nth-of-type(2) > div.card:nth-of-type(1) > img
  [HIGH] Form field (textbox) has no label @ 0:45  body > form > input
  [MEDIUM] Link text "Read more" says nothing on its own @ 0:23  div.cards:nth-of-type(2) > div.card:nth-of-type(1) > p > a
  [MEDIUM] Image text alternative is not useful @ 0:25  body > div.cards:nth-of-type(2) > div.card:nth-of-type(2) > img
  [MEDIUM] Page has no main landmark
  [MEDIUM] Page language is not set
  [LOW] Reading order jumps back up the page @ 0:14  body > div.hero:nth-of-type(1) > h1
  ...and 1 more in report.md
```

Accessibility checkers give you a list of rule IDs. hear-it gives you the second where your cart icon is announced as just "button", so you can send a teammate a 10-second clip instead of a WCAG link.

## Install

As a plugin:

```
/plugin marketplace add A2M33/hear-it
/plugin install hear-it@hear-it
```

Or copy `skills/hear-it` into `~/.claude/skills/` (all projects) or `.claude/skills/` (one project).

You need Node 18+, Chrome, Edge or Playwright's Chromium, and ffmpeg for the video. The first run installs the npm packages. The voice comes from your OS: Windows SAPI, macOS `say` or `espeak-ng` on Linux. Nothing goes to a server.

## Use it

Talk to Claude:

- "How does this page sound to a screen reader?"
- "Make an accessibility video of the signup form."
- "Check localhost:5173 for screen reader problems and fix them."
- "Run hear-it on every PR."

Or run the script yourself:

```
node skills/hear-it/scripts/hear.mjs http://localhost:5173 --out hear-it-out
node skills/hear-it/scripts/hear.mjs dist/index.html --start "form#signup"
node skills/hear-it/scripts/hear.mjs https://example.com --no-video --fail-on high
```

The output folder gets `hear-it.mp4`, `report.md` (problems with time stamps, then the full transcript), `report.json` and `transcript.srt`.

## What it reports

| Severity | Checks |
|---|---|
| high | buttons and links with no name, images with no alt, form fields with no label, focusable elements hidden with `aria-hidden` |
| medium | file names as alt text, "Read more" and "Click here" links, empty headings, no h1, no `<main>`, no `lang` |
| low | skipped heading levels, links with the same name going to different pages, reading order that jumps back up, no `<title>` |

[references/checks.md](skills/hear-it/references/checks.md) explains each rule and its false positives.

## In CI

The repo is also a GitHub Action. It writes the problems into the job summary and attaches the video to the run:

```yaml
- uses: A2M33/hear-it@v1
  with:
    url: http://localhost:4173
    fail-on: high
```

Serve your build in an earlier step. Full setup in [references/ci.md](skills/hear-it/references/ci.md).

## Limits

[Guidepup's virtual screen reader](https://github.com/guidepup/virtual-screen-reader) makes the announcements. It follows NVDA and VoiceOver browse mode closely, but real screen readers word some things differently. Use hear-it for the first pass and to show the problem to your team, and test with a real screen reader before a release. It reads the page as it loads, so menus behind a click and form errors after submit need their own URL or state. It does not check colour contrast or focus styles; axe and Lighthouse cover those. A clean report does not mean WCAG conformance.

## License

MIT
