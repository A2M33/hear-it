// Minimal 16-bit PCM WAV reading and writing.
import { readFileSync, writeFileSync } from 'node:fs';

export const RATE = 22050;

export function parseWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a WAV file');
  }
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        rate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt chunk');
      // Streamed WAVs (espeak to a pipe, say) may leave the size at 0 or 0xFFFFFFFF.
      if (size === 0 || size === 0xffffffff || body + size > buf.length) size = buf.length - body;
      size -= size % (fmt.channels * (fmt.bits / 8));
      return { ...fmt, data: buf.subarray(body, body + size) };
    }
    off = body + size + (size % 2);
  }
  throw new Error('WAV has no data chunk');
}

export function readWav(file) {
  return parseWav(readFileSync(file));
}

export function isStandard(w) {
  return w.format === 1 && w.channels === 1 && w.bits === 16 && w.rate === RATE;
}

export function durationOf(w) {
  return w.data.length / (w.rate * w.channels * (w.bits / 8));
}

export function writeWav(file, pcm, rate = RATE) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  writeFileSync(file, Buffer.concat([header, pcm]));
}

// Cut the silence speech engines put before and after a clip, keeping a short margin.
export function trimSilence(pcm, { threshold = 400, marginSeconds = 0.04, rate = RATE } = {}) {
  const n = Math.floor(pcm.length / 2);
  let a = 0;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < threshold) a++;
  if (a === n) return Buffer.alloc(0);
  let b = n - 1;
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < threshold) b--;
  const m = Math.round(marginSeconds * rate);
  return pcm.subarray(Math.max(0, a - m) * 2, Math.min(n, b + 1 + m) * 2);
}

export function samplesFor(seconds, rate = RATE) {
  return Math.round(seconds * rate);
}

// Lay clips end to end, each padded with silence to its slot length.
export function joinClips(clips, rate = RATE) {
  const parts = [];
  for (const { pcm, seconds } of clips) {
    const slot = samplesFor(seconds, rate) * 2;
    const body = pcm ? pcm.subarray(0, Math.min(pcm.length, slot)) : Buffer.alloc(0);
    parts.push(body, Buffer.alloc(slot - body.length));
  }
  return Buffer.concat(parts);
}
