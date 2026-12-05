// Generates a placeholder track: a simple arpeggio over a drone, as 16-bit mono WAV.

import type { ToneRecipe } from "../src/lib/catalogue";

const SAMPLE_RATE = 22050;

export function renderTone(recipe: ToneRecipe, bpm: number, durationSec: number): Buffer {
  const total = SAMPLE_RATE * durationSec;
  const samples = new Float32Array(total);
  const noteLen = 60 / bpm / recipe.notesPerBeat;
  const hz = (semitones: number) => recipe.rootHz * Math.pow(2, semitones / 12);

  // Arpeggio: walk up and down the scale, one octave up.
  const pattern = [...recipe.scale, ...recipe.scale.slice(1, -1).reverse()].map((s) => s + 12);
  for (let i = 0; i < total; i++) {
    const t = i / SAMPLE_RATE;
    const step = Math.floor(t / noteLen);
    const inNote = (t % noteLen) / noteLen;
    const env = Math.exp(-4 * inNote);
    const note = Math.sin(2 * Math.PI * hz(pattern[step % pattern.length]) * t) * env * 0.35;
    const drone = (Math.sin(2 * Math.PI * hz(0) * t) + 0.5 * Math.sin(2 * Math.PI * hz(7) * t)) * 0.12;
    const fade = Math.min(1, t / 1.5, (durationSec - t) / 1.5);
    samples[i] = (note + drone) * fade;
  }
  return toWav(samples);
}

function toWav(samples: Float32Array): Buffer {
  const dataLen = samples.length * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  }
  return buf;
}
