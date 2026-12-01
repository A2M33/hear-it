// Timing, subtitles and the ffmpeg call that turns frames + audio into an MP4.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function srtTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

// Slot length for each step: the speech plus a short gap, never shorter than minSeconds.
export function timeline(speechSeconds, { gap = 0.3, minSeconds = 0.9 } = {}) {
  let t = 0;
  return speechSeconds.map((d) => {
    const seconds = Math.max(minSeconds, d + gap);
    const slot = { start: t, seconds };
    t += seconds;
    return slot;
  });
}

// Fallback length when there is no voice: roughly how long a screen reader takes at ~190 wpm.
export function estimateSeconds(text) {
  const words = (text || '').split(/\s+/).filter(Boolean).length;
  return words ? words * 0.32 + 0.2 : 0;
}

export function srt(steps, slots) {
  return steps.map((s, i) => `${i + 1}\n${srtTime(slots[i].start)} --> ${srtTime(slots[i].start + slots[i].seconds)}\n${s.phrase || '(silence)'}\n`).join('\n');
}

export function hasFfmpeg() {
  const r = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  return !r.error && r.status === 0;
}

// Normalize any WAV to 22.05 kHz mono 16-bit.
export function convertWav(src, dst) {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-ac', '1', '-ar', '22050', '-c:a', 'pcm_s16le', dst], { encoding: 'utf8' });
  return r.status === 0;
}

export function renderMp4({ outDir, frames, slots, audio, subtitles, output }) {
  const list = ['ffconcat version 1.0'];
  frames.forEach((f, i) => {
    list.push(`file '${f.replace(/\\/g, '/')}'`, `duration ${slots[i].seconds.toFixed(3)}`);
  });
  // The concat demuxer ignores the last duration unless the last file is repeated.
  list.push(`file '${frames[frames.length - 1].replace(/\\/g, '/')}'`);
  writeFileSync(join(outDir, 'frames.ffconcat'), list.join('\n') + '\n', 'utf8');

  const args = ['-y', '-loglevel', 'error',
    '-f', 'concat', '-safe', '0', '-i', 'frames.ffconcat',
    '-i', audio,
    '-i', subtitles,
    '-map', '0:v', '-map', '1:a', '-map', '2:s',
    '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-c:a', 'aac', '-b:a', '128k',
    '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', '0',
    '-movflags', '+faststart', '-shortest',
    output];
  const r = spawnSync('ffmpeg', args, { cwd: outDir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${(r.stderr || '').trim().split('\n').slice(-5).join('\n')}`);
}
