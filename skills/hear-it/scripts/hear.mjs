#!/usr/bin/env node
// hear-it: walk a web page the way a screen reader user does and render what they hear.
//
//   node hear.mjs <url-or-html-file> [options]
//
// Writes into --out (default ./hear-it-out):
//   hear-it.mp4      the page with the spoken item boxed, captions, and the voice
//   report.md        problems with time stamps and fixes, then the transcript
//   report.json      the same for tools
//   transcript.srt   captions
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { findProblems, problemByStep, exceeds, condense } from './lib/findings.mjs';
import { detectVoice, synthesize, speakable } from './lib/tts.mjs';
import { readWav, isStandard, joinClips, writeWav, trimSilence, RATE } from './lib/wav.mjs';
import { timeline, estimateSeconds, srt, clock, hasFfmpeg, convertWav, renderMp4 } from './lib/render.mjs';
import { buildJson, buildMarkdown, counts } from './lib/report.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

const HELP = `Usage: node hear.mjs <url-or-html-file> [options]

  --out <dir>        output folder (default: hear-it-out)
  --start <css>      read only this part of the page, e.g. --start "form#checkout"
  --max <n>          stop after n screen reader steps (default: 300)
  --verbosity <v>    normal: drop the "end of link/list item/paragraph" and
                     repeated link text real screen readers do not say;
                     full: keep every phrase (default: normal)
  --width <px>       viewport width (default: 1280)
  --height <px>      viewport height (default: 720)
  --wpm <n>          speech rate in words per minute (default: 190)
  --voice <name>     voice name for SAPI / say / espeak
  --wait <ms>        extra wait after load before walking (default: 500)
  --browser <name>   chromium | chrome | msedge (default: try all in that order)
  --no-video         skip frames and MP4; report and transcript only
  --keep-frames      keep the PNG frames next to the video
  --fail-on <level>  exit 1 if a problem at this level or worse is found:
                     high | medium | low | none (default: none)
  -h, --help         show this help`;

function fail(msg) {
  console.error(`hear-it: ${msg}`);
  process.exit(2);
}

let opts;
try {
  opts = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', default: 'hear-it-out' },
      max: { type: 'string', default: '300' },
      start: { type: 'string' },
      verbosity: { type: 'string', default: 'normal' },
      width: { type: 'string', default: '1280' },
      height: { type: 'string', default: '720' },
      wpm: { type: 'string', default: '190' },
      voice: { type: 'string' },
      wait: { type: 'string', default: '500' },
      browser: { type: 'string' },
      'no-video': { type: 'boolean', default: false },
      'keep-frames': { type: 'boolean', default: false },
      'fail-on': { type: 'string', default: 'none' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
} catch (e) {
  fail(`${e.message}\n\n${HELP}`);
}
const { values: o, positionals } = opts;
if (o.help) {
  console.log(HELP);
  process.exit(0);
}
if (positionals.length !== 1) fail(`give exactly one URL or HTML file\n\n${HELP}`);
try {
  exceeds([], o['fail-on']); // validates the value early
} catch (e) {
  fail(e.message);
}
if (!['normal', 'full'].includes(o.verbosity)) fail(`--verbosity must be normal or full (got "${o.verbosity}")`);

function toUrl(target) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target) || target.startsWith('about:') || target.startsWith('data:')) return target;
  if (existsSync(target)) return pathToFileURL(resolve(target)).href;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/.test(target)) return `http://${target}`;
  return `https://${target}`;
}

async function launch(chromium, wanted) {
  const order = wanted ? [wanted] : ['chromium', 'chrome', 'msedge'];
  const errors = [];
  for (const name of order) {
    try {
      return await chromium.launch(name === 'chromium' ? {} : { channel: name });
    } catch (e) {
      errors.push(`${name}: ${e.message.split('\n')[0]}`);
    }
  }
  fail(`no browser could start.\n  ${errors.join('\n  ')}\nInstall one with: npx playwright install chromium`);
}

async function bundlePageCode() {
  const { build } = await import('esbuild');
  const r = await build({
    entryPoints: [join(HERE, 'lib', 'page-entry.js')],
    bundle: true, format: 'iife', platform: 'browser', write: false, minify: true,
    absWorkingDir: HERE, logLevel: 'silent',
  });
  return r.outputFiles[0].text;
}

const url = toUrl(positionals[0]);
const outDir = resolve(o.out);
const maxSteps = Math.max(1, parseInt(o.max, 10) || 300);
const width = parseInt(o.width, 10) || 1280;
const height = parseInt(o.height, 10) || 720;
const wpm = parseInt(o.wpm, 10) || 190;
const wantVideo = !o['no-video'];

let playwright;
try {
  playwright = await import('playwright');
} catch {
  fail(`dependencies are missing. Run: npm install --prefix "${HERE}"`);
}

mkdirSync(outDir, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'hear-it-'));
const framesDir = join(outDir, 'frames');
let browser;

try {
  const pageCode = await bundlePageCode();
  browser = await launch(playwright.chromium, o.browser);
  // Some sites refuse "HeadlessChrome"; present the same browser without that word.
  const probe = await browser.newPage();
  const userAgent = (await probe.evaluate(() => navigator.userAgent)).replace('HeadlessChrome', 'Chrome');
  await probe.close();
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', bypassCSP: true, userAgent,
  });
  const page = await context.newPage();
  console.error(`hear-it: opening ${url}`);
  // Wait for the DOM only; a slow image or tracker must not stop the walk.
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => fail(`could not open ${url}: ${e.message.split('\n')[0]}`));
  if (res && res.status() >= 400) console.error(`hear-it: warning: the page answered HTTP ${res.status()}; the report describes that error page`);
  await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(parseInt(o.wait, 10) || 0);
  await page.addScriptTag({ content: pageCode });

  const { steps: raw, complete } = await page.evaluate(([n, start]) => window.__hearIt.walk(n, start), [maxSteps, o.start || null])
    .catch((e) => fail(e.message.replace(/^page\.evaluate: (Error: )?/, '').split('\n')[0]));
  if (!raw.length) fail('the screen reader found nothing to read on this page');
  const truncated = !complete;
  const steps = o.verbosity === 'full' ? raw : condense(raw);
  const meta = await page.evaluate(() => window.__hearIt.meta());
  const findings = findProblems(steps, meta);
  const problems = problemByStep(findings);
  console.error(`hear-it: ${steps.length} steps${truncated ? ' (step limit reached)' : ''}, ${findings.length} problem(s)`);

  // Speech: one clip per distinct phrase.
  const voice = detectVoice();
  if (!voice) console.error('hear-it: no text-to-speech voice found; the video will be silent (captions only)');
  const texts = [...new Set(steps.map((s) => speakable(s.phrase)).filter(Boolean))];
  const clipFile = new Map(texts.map((t, k) => [t, join(work, `clip-${k}.wav`)]));
  let written = new Set();
  if (voice) {
    console.error(`hear-it: speaking ${texts.length} phrases with ${voice.name}`);
    try {
      written = synthesize(texts.map((t) => ({ text: t, file: clipFile.get(t) })), { voice, wpm, workDir: work, voiceName: o.voice });
    } catch (e) {
      console.error(`hear-it: speech failed, continuing without sound: ${e.message}`);
    }
  }
  const ffmpeg = hasFfmpeg();
  const pcm = new Map();
  for (const [t, f] of clipFile) {
    if (!written.has(f)) continue;
    try {
      let w = readWav(f);
      if (!isStandard(w) && ffmpeg) {
        const fixed = f.replace(/\.wav$/, '.std.wav');
        if (convertWav(f, fixed)) w = readWav(fixed);
      }
      if (isStandard(w)) {
        const data = trimSilence(w.data);
        pcm.set(t, { pcm: data, seconds: data.length / 2 / RATE });
      }
    } catch { /* treat as silent */ }
  }
  const speech = steps.map((s) => {
    const t = speakable(s.phrase);
    return pcm.get(t)?.seconds ?? estimateSeconds(t);
  });
  const slots = timeline(speech);

  let video = null;
  writeFileSync(join(outDir, 'transcript.srt'), srt(steps, slots), 'utf8');
  if (wantVideo) {
    if (!ffmpeg) {
      console.error('hear-it: ffmpeg not found, skipping the MP4 (install ffmpeg and run again)');
    } else {
      rmSync(framesDir, { recursive: true, force: true });
      mkdirSync(framesDir);
      const frames = [];
      for (let i = 0; i < steps.length; i++) {
        await page.evaluate(([n, k, info]) => window.__hearIt.show(n, k, info), [i, steps[i].k, {
          phrase: steps[i].phrase, problem: problems.get(i) || '', total: steps.length, clock: clock(slots[i].start),
        }]);
        const rel = `frames/${String(i + 1).padStart(4, '0')}.png`;
        await page.screenshot({ path: join(outDir, rel), animations: 'disabled', caret: 'hide' });
        frames.push(rel);
        if ((i + 1) % 50 === 0) console.error(`hear-it: ${i + 1}/${steps.length} frames`);
      }
      await page.evaluate(() => window.__hearIt.hide());
      const audio = join(work, 'speech.wav');
      writeWav(audio, joinClips(steps.map((s, i) => ({ pcm: pcm.get(speakable(s.phrase))?.pcm, seconds: slots[i].seconds }))));
      const output = join(outDir, 'hear-it.mp4');
      console.error('hear-it: rendering MP4');
      renderMp4({ outDir, frames, slots, audio, subtitles: 'transcript.srt', output });
      rmSync(join(outDir, 'frames.ffconcat'), { force: true });
      if (!o['keep-frames']) rmSync(framesDir, { recursive: true, force: true });
      video = output;
    }
  }

  const json = buildJson({ meta, steps, slots, findings, video, voice: pcm.size ? voice : null, truncated });
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(json, null, 2) + '\n', 'utf8');
  writeFileSync(join(outDir, 'report.md'), buildMarkdown(json), 'utf8');

  const c = counts(findings);
  console.log(`hear-it: ${meta.title || url}`);
  console.log(`  ${steps.length} steps, ${clock(json.duration)} of speech; problems: ${c.high} high, ${c.medium} medium, ${c.low} low`);
  for (const f of findings.slice(0, 8)) {
    const at = f.steps.length ? ` @ ${clock(slots[f.steps[0]].start)}` : '';
    console.log(`  [${f.severity.toUpperCase()}] ${f.title}${at}${f.selector ? `  ${f.selector}` : ''}`);
  }
  if (findings.length > 8) console.log(`  ...and ${findings.length - 8} more in report.md`);
  if (video) console.log(`  video:  ${video}`);
  console.log(`  report: ${join(outDir, 'report.md')}`);
  process.exitCode = exceeds(findings, o['fail-on']) ? 1 : 0;
} catch (e) {
  console.error(`hear-it: ${e.stack || e.message}`);
  process.exitCode = 2;
} finally {
  if (browser) await browser.close().catch(() => {});
  rmSync(work, { recursive: true, force: true });
}
