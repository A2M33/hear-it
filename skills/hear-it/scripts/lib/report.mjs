// report.md for people, report.json for Claude and CI.
import { clock } from './render.mjs';

const LABEL = { high: 'HIGH', medium: 'MEDIUM', low: 'LOW' };

export function counts(findings) {
  const c = { high: 0, medium: 0, low: 0 };
  for (const f of findings) c[f.severity]++;
  return c;
}

export function buildJson({ meta, steps, slots, findings, video, voice, truncated }) {
  return {
    tool: 'hear-it',
    version: 1,
    url: meta.url,
    title: meta.title,
    lang: meta.lang,
    voice: voice ? voice.name : null,
    video,
    truncated,
    duration: slots.length ? +(slots.at(-1).start + slots.at(-1).seconds).toFixed(2) : 0,
    counts: counts(findings),
    findings: findings.map((f) => ({
      ...f,
      at: f.steps.map((i) => ({ step: i + 1, time: clock(slots[i].start), phrase: steps[i].phrase })),
    })),
    steps: steps.map((s, i) => ({
      step: i + 1,
      time: +slots[i].start.toFixed(2),
      phrase: s.phrase,
      tag: s.tag,
      selector: s.selector,
    })),
  };
}

export function buildMarkdown(json) {
  const c = json.counts;
  const lines = [];
  lines.push(`# What a screen reader hears on ${json.title ? `"${json.title}"` : json.url}`, '');
  lines.push(`${json.url}`, '');
  lines.push(`${json.steps.length} steps, ${clock(json.duration)} of speech. ` +
    `Problems: ${c.high} high, ${c.medium} medium, ${c.low} low.` +
    (json.truncated ? ' The walk stopped at the step limit before the end of the page.' : ''), '');
  if (json.video) lines.push(`Video: \`${json.video}\``, '');
  if (!json.voice) lines.push('No text-to-speech voice was found, so the video has captions but no sound.', '');

  if (json.findings.length) {
    lines.push('## Problems', '');
    json.findings.forEach((f, n) => {
      lines.push(`### ${n + 1}. [${LABEL[f.severity]}] ${f.title}`, '');
      if (f.at.length) {
        const shown = f.at.slice(0, 6).map((a) => `${a.time} (step ${a.step})`).join(', ');
        lines.push(`Heard at ${shown}${f.at.length > 6 ? ` and ${f.at.length - 6} more` : ''}.`, '');
      }
      lines.push(f.detail, '');
      if (f.selector) lines.push(`Element: \`${f.selector}\``, '');
      if (f.html) lines.push('```html', f.html, '```', '');
      lines.push(`Fix: ${f.fix}`, '');
    });
  } else {
    lines.push('No problems found by the automatic checks. Listen to the video anyway: whether the order and wording make sense is something only a person can judge.', '');
  }

  lines.push('## Transcript', '');
  for (const s of json.steps) lines.push(`- \`${clock(s.time)}\` ${s.phrase || '(silence)'}`);
  lines.push('');
  return lines.join('\n');
}
