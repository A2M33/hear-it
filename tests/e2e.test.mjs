// Runs the real CLI in a real browser. Needs `npm ci` in skills/hear-it/scripts and a browser.
// Set HEAR_IT_NO_VIDEO=1 to skip the MP4 (for machines without ffmpeg).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(root, 'skills', 'hear-it', 'scripts', 'hear.mjs');
const video = !process.env.HEAR_IT_NO_VIDEO;

function run(fixture, ...args) {
  const out = mkdtempSync(join(tmpdir(), 'hear-it-e2e-'));
  const r = spawnSync(process.execPath, [cli, join(root, 'tests', 'fixtures', fixture), '--out', out, ...(video ? [] : ['--no-video']), ...args], { encoding: 'utf8', timeout: 240000 });
  const reportFile = join(out, 'report.json');
  const report = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null;
  return { ...r, out, report };
}

test('broken shop page: finds the planted problems and renders a video', () => {
  const r = run('shop.html', '--fail-on', 'high');
  assert.equal(r.status, 1, r.stderr);
  const rules = r.report.findings.map((f) => f.rule);
  for (const rule of ['control-no-name', 'image-no-name', 'field-no-name', 'link-vague', 'image-bad-name', 'no-main', 'no-lang', 'order-jump', 'heading-skip']) {
    assert.ok(rules.includes(rule), `missing ${rule}; got ${rules.join(', ')}`);
  }
  assert.equal(r.report.steps[0].phrase, 'document');
  assert.equal(r.report.steps.at(-1).phrase, 'end of document');
  assert.ok(r.report.steps.some((s) => s.phrase === 'heading, Lamps that stay on, level 1'));
  const cart = r.report.findings.find((f) => f.rule === 'control-no-name');
  assert.match(cart.selector, /button\.cart/);
  assert.equal(cart.at[0].phrase, 'button');
  assert.ok(existsSync(join(r.out, 'report.md')));
  assert.ok(existsSync(join(r.out, 'transcript.srt')));
  if (video) {
    const mp4 = join(r.out, 'hear-it.mp4');
    assert.ok(existsSync(mp4), 'no MP4');
    assert.ok(statSync(mp4).size > 50000, 'MP4 is suspiciously small');
    assert.ok(!existsSync(join(r.out, 'frames')), 'frames were not cleaned up');
  }
});

test('fixed page: no high or medium problems, exit 0 with --fail-on medium', () => {
  const r = run('good.html', '--fail-on', 'medium');
  assert.equal(r.status, 0, `${r.stderr}\n${JSON.stringify(r.report?.findings, null, 2)}`);
  assert.equal(r.report.counts.high, 0);
  assert.equal(r.report.counts.medium, 0);
  // alt="" images are skipped by screen readers.
  assert.equal(r.report.steps.filter((s) => s.phrase.startsWith('image')).length, 1);
});

test('step limit is reported as truncated', () => {
  const r = run('shop.html', '--max', '5', '--no-video');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.report.steps.length, 5);
  assert.equal(r.report.truncated, true);
});

test('--start reads only the matched part', () => {
  const r = run('shop.html', '--start', 'form', '--no-video');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.report.steps.map((s) => s.phrase), ['form', 'textbox, placeholder you@example.com', 'button, Subscribe', 'end of form']);
  assert.deepEqual(r.report.findings.map((f) => f.rule).sort(), ['field-no-name', 'no-lang', 'no-main']);
});

test('--start that matches nothing exits 2 with a clear message', () => {
  const r = run('shop.html', '--start', '#nope', '--no-video');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /matches nothing/);
});

test('--verbosity full keeps every phrase', () => {
  const r = run('shop.html', '--verbosity', 'full', '--no-video');
  assert.ok(r.report.steps.some((s) => s.phrase === 'end of paragraph'));
});

test('bad --fail-on value exits 2', () => {
  const r = spawnSync(process.execPath, [cli, 'x.html', '--fail-on', 'loud'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});
