// Offline text to speech with what the OS already has:
// Windows SAPI (System.Speech), macOS `say`, Linux `espeak-ng` / `espeak`.
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RATE } from './wav.mjs';

// `say` can hang forever on machines with no logged-in GUI session (CI runners), so every
// speech call has a timeout; on timeout hear-it carries on without sound.
const CLIP_TIMEOUT = 15000;

function has(cmd, args = ['--version']) {
  const r = spawnSync(cmd, args, { stdio: 'ignore', shell: false, timeout: 10000 });
  return !r.error;
}

export function detectVoice(platform = process.platform) {
  if (platform === 'win32') {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ($s.GetInstalledVoices() | ? Enabled | select -First 1).VoiceInfo.Name'],
    { encoding: 'utf8', timeout: 20000 });
    const name = (r.stdout || '').trim();
    return !r.error && r.status === 0 && name ? { engine: 'sapi', name } : null;
  }
  if (platform === 'darwin') return has('say', ['-v', '?']) ? { engine: 'say', name: 'say' } : null;
  for (const cmd of ['espeak-ng', 'espeak']) if (has(cmd)) return { engine: 'espeak', name: cmd };
  return null;
}

const SAPI_SCRIPT = `
param([string]$List, [int]$Rate, [string]$Voice)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($Voice) { try { $s.SelectVoice($Voice) } catch { } }
$s.Rate = $Rate
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(${RATE}, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$items = [System.IO.File]::ReadAllText($List, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
foreach ($it in $items) {
  $s.SetOutputToWaveFile($it.file, $fmt)
  $s.Speak([string]$it.text)
}
$s.SetOutputToNull()
$s.Dispose()
`;

// Speak each item ({ text, file }) into its own WAV. Returns the files that were written.
export function synthesize(items, { voice, wpm = 190, workDir, voiceName } = {}) {
  if (!voice || !items.length) return new Set();
  if (voice.engine === 'sapi') {
    const script = join(workDir, 'sapi.ps1');
    const list = join(workDir, 'speech.json');
    writeFileSync(script, '﻿' + SAPI_SCRIPT, 'utf8');
    writeFileSync(list, JSON.stringify(items), 'utf8');
    const rate = Math.max(-10, Math.min(10, Math.round((wpm - 180) / 18)));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script, '-List', list, '-Rate', String(rate), '-Voice', voiceName || ''],
    { encoding: 'utf8', timeout: 20000 + items.length * 3000 });
    if (r.error) throw new Error(`Windows speech did not finish: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`Windows speech failed: ${(r.stderr || r.stdout || '').trim()}`);
  } else {
    items.forEach((it, k) => {
      const txt = join(workDir, `speech-${k}.txt`);
      writeFileSync(txt, it.text, 'utf8');
      const args = voice.engine === 'say'
        ? [...(voiceName ? ['-v', voiceName] : []), '-r', String(wpm), '-f', txt, '-o', it.file, '--file-format=WAVE', `--data-format=LEI16@${RATE}`]
        : [...(voiceName ? ['-v', voiceName] : []), '-s', String(wpm), '-f', txt, '-w', it.file];
      const r = spawnSync(voice.engine === 'say' ? 'say' : voice.name, args, { encoding: 'utf8', timeout: CLIP_TIMEOUT });
      if (r.error) throw new Error(`${voice.name} did not finish (${r.error.code || r.error.message})`);
      if (r.status !== 0) throw new Error(`${voice.name} failed: ${(r.stderr || '').trim()}`);
    });
  }
  return new Set(items.map((it) => it.file).filter((f) => existsSync(f)));
}

export function speakable(phrase) {
  return (phrase || '').replace(/\s+/g, ' ').trim();
}
