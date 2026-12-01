import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findProblems, exceeds, problemByStep, roleOf, condense } from '../skills/hear-it/scripts/lib/findings.mjs';
import { parseWav, writeWav, joinClips, trimSilence, durationOf, RATE } from '../skills/hear-it/scripts/lib/wav.mjs';
import { timeline, srt, clock } from '../skills/hear-it/scripts/lib/render.mjs';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const el = (phrase, name, extra = {}) => ({ phrase, name, nodeType: 'element', tag: 'x', selector: 'x', html: '', rect: null, pinned: false, ...extra });
const text = (phrase, extra = {}) => ({ phrase, name: null, nodeType: 'text', tag: 'p', selector: 'p', html: '', rect: null, pinned: false, ...extra });
const okMeta = { lang: 'en', title: 'T', hiddenFocusables: [] };
const base = [el('document', ''), el('main', ''), el('heading, Hi, level 1', 'Hi')];
const rules = (f) => f.map((x) => x.rule);

test('roleOf takes the first part of the phrase', () => {
  assert.equal(roleOf('heading, Shop, level 1'), 'heading');
  assert.equal(roleOf('button'), 'button');
  assert.equal(roleOf(''), '');
});

test('a clean page has no findings', () => {
  assert.deepEqual(findProblems([...base, el('button, Save', 'Save')], okMeta), []);
});

test('unnamed button, image and field are high', () => {
  const f = findProblems([...base, el('button', ''), el('image', ''), el('textbox, placeholder Email', '')], okMeta);
  assert.deepEqual(rules(f), ['control-no-name', 'image-no-name', 'field-no-name']);
  assert.ok(f.every((x) => x.severity === 'high'));
  assert.deepEqual(f.map((x) => x.steps[0]), [3, 4, 5]);
});

test('checkbox state words do not count as a name', () => {
  const f = findProblems([...base, el('checkbox, not checked', '')], okMeta);
  assert.deepEqual(rules(f), ['field-no-name']);
});

test('text nodes are never reported as unnamed', () => {
  assert.deepEqual(findProblems([...base, text('button')], okMeta), []);
});

test('file name alt text is medium', () => {
  const f = findProblems([...base, el('image, IMG_4031.jpg', 'IMG_4031.jpg'), el('image, photo 3', 'photo 3')], okMeta);
  assert.deepEqual(rules(f), ['image-bad-name', 'image-bad-name']);
});

test('heading checks: no h1, skipped level, empty heading', () => {
  const f = findProblems([el('main', ''), el('heading, A, level 2', 'A'), el('heading, B, level 4', 'B'), el('heading, level 3', '')], okMeta);
  assert.deepEqual(rules(f).sort(), ['heading-empty', 'heading-skip', 'no-h1']);
});

test('missing main, lang and title', () => {
  const f = findProblems([el('heading, Hi, level 1', 'Hi')], { lang: '', title: '', hiddenFocusables: [] });
  assert.deepEqual(rules(f).sort(), ['no-lang', 'no-main', 'no-title']);
});

test('vague links are grouped into one finding', () => {
  const f = findProblems([...base,
    el('link, Read more', 'Read more', { href: '/a' }),
    el('link, Read more', 'Read more', { href: '/b' }),
    el('link, read more!', 'read more!', { href: '/c' })], okMeta);
  assert.deepEqual(rules(f), ['link-vague']);
  assert.deepEqual(f[0].steps, [3, 4, 5]);
});

test('same link name to different pages is low', () => {
  const f = findProblems([...base,
    el('link, Pricing', 'Pricing', { href: '/a' }),
    el('link, Pricing', 'Pricing', { href: '/b' })], okMeta);
  assert.deepEqual(rules(f), ['link-duplicate']);
  assert.equal(f[0].severity, 'low');
});

test('same link name to the same page is fine', () => {
  const f = findProblems([...base,
    el('link, Pricing', 'Pricing', { href: '/a' }),
    el('link, Pricing', 'Pricing', { href: '/a' })], okMeta);
  assert.deepEqual(f, []);
});

test('reading order jumping up in the same column is flagged, side columns are not', () => {
  const r = (x, y, w, h) => ({ x, y, w, h });
  const jump = findProblems([...base.map((s) => ({ ...s })),
    text('Below', { rect: r(40, 300, 400, 30) }),
    el('heading, Above, level 2', 'Above', { rect: r(40, 200, 400, 50) })], okMeta);
  assert.deepEqual(rules(jump), ['order-jump']);

  const sidebar = findProblems([...base,
    text('Main column', { rect: r(40, 600, 600, 30) }),
    text('Sidebar', { rect: r(700, 100, 300, 30) })], okMeta);
  assert.deepEqual(sidebar, []);

  const pinned = findProblems([...base,
    text('Content', { rect: r(40, 900, 600, 30) }),
    text('Sticky bar', { rect: r(0, 0, 1280, 60), pinned: true })], okMeta);
  assert.deepEqual(pinned, []);
});

test('focusable inside aria-hidden is high', () => {
  const f = findProblems(base, { ...okMeta, hiddenFocusables: [{ selector: 'div > a', html: '<a>', rect: null }] });
  assert.deepEqual(rules(f), ['hidden-focusable']);
  assert.equal(f[0].selector, 'div > a');
});

test('findings are sorted high to low', () => {
  const f = findProblems([el('heading, A, level 1', 'A'), el('image, x.png', 'x.png'), el('button', '')], { lang: 'en', title: '', hiddenFocusables: [] });
  assert.deepEqual(f.map((x) => x.severity), ['high', 'medium', 'medium', 'low']);
});

test('exceeds respects the level', () => {
  const f = [{ severity: 'medium', steps: [] }];
  assert.equal(exceeds(f, 'high'), false);
  assert.equal(exceeds(f, 'medium'), true);
  assert.equal(exceeds(f, 'low'), true);
  assert.equal(exceeds(f, 'none'), false);
  assert.throws(() => exceeds(f, 'loud'));
});

test('problemByStep keeps the first (worst) problem per step', () => {
  const m = problemByStep([{ title: 'A', steps: [1, 2] }, { title: 'B', steps: [2] }]);
  assert.equal(m.get(1), 'A');
  assert.equal(m.get(2), 'A');
});

test('wav round trip, trim and join', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hear-it-test-'));
  const n = RATE / 2;
  const pcm = Buffer.alloc(n * 2);
  for (let i = Math.floor(n / 4); i < Math.floor((3 * n) / 4); i++) pcm.writeInt16LE(i % 2 ? 8000 : -8000, i * 2);
  const file = join(dir, 'a.wav');
  writeWav(file, pcm);
  const w = parseWav(readFileSync(file));
  assert.equal(w.rate, RATE);
  assert.equal(w.channels, 1);
  assert.equal(durationOf(w), 0.5);
  const t = trimSilence(w.data);
  assert.ok(t.length / 2 / RATE > 0.24 && t.length / 2 / RATE < 0.36, `trimmed to ${t.length / 2 / RATE}s`);
  assert.equal(trimSilence(Buffer.alloc(200)).length, 0);
  const joined = joinClips([{ pcm: t, seconds: 1 }, { pcm: null, seconds: 0.5 }]);
  assert.equal(joined.length, Math.round(1.5 * RATE) * 2);
});

test('parseWav handles a streamed data size of 0xFFFFFFFF', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hear-it-test-'));
  const file = join(dir, 'b.wav');
  writeWav(file, Buffer.alloc(RATE * 2));
  const buf = readFileSync(file);
  buf.writeUInt32LE(0xffffffff, 40);
  assert.equal(durationOf(parseWav(buf)), 1);
});

test('condense drops chatter real screen readers skip, keeps landmarks', () => {
  const steps = [
    el('list', ''), el('listitem, level 1, position 1, set size 1', ''),
    el('link, Sign in', 'Sign in'), text('Sign in'), el('end of link, Sign in', 'Sign in'),
    el('end of listitem, level 1, position 1, set size 1', ''), el('end of list', ''),
    el('end of navigation, Main', ''), text('Sign in again'),
  ];
  assert.deepEqual(condense(steps).map((s) => s.phrase), [
    'list', 'listitem, level 1, position 1, set size 1', 'link, Sign in', 'end of list', 'end of navigation, Main', 'Sign in again',
  ]);
});

test('page-level checks trust the DOM when the walk was partial', () => {
  const f = findProblems([el('form', ''), el('textbox, Email', 'Email')], { ...okMeta, hasH1: true, hasMain: true });
  assert.deepEqual(f, []);
});

test('timeline, clock and srt', () => {
  const slots = timeline([1, 0, 2.5]);
  assert.deepEqual(slots.map((s) => +s.seconds.toFixed(2)), [1.3, 0.9, 2.8]);
  assert.equal(+slots[2].start.toFixed(2), 2.2);
  assert.equal(clock(75.9), '1:15');
  const out = srt([{ phrase: 'a' }, { phrase: '' }, { phrase: 'c' }], slots);
  assert.match(out, /^1\n00:00:00,000 --> 00:00:01,300\na\n/);
  assert.match(out, /\(silence\)/);
  assert.match(out, /00:00:02,200 --> 00:00:05,000\nc/);
});
