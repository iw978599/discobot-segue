import { Mp3Encoder } from '@breezystack/lamejs';

// The mix as an MP3, by LAME (lamejs, LGPL-3.0). LAME is used nowhere else, so it stays a file of its own.
// Pieces of any length come in; the file's bytes go back once at the end.
export type ToMp3 = { type: 'start'; rate: number } | { type: 'sound'; left: Float32Array; right: Float32Array } | { type: 'finish' };
export type FromMp3 = { type: 'taken' } | { type: 'done'; pieces: Uint8Array[] } | { type: 'failed'; error: string };

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToMp3>) => void) | null; postMessage(message: FromMp3, transfer?: Transferable[]): void };
let encoder: Mp3Encoder | null = null, pieces: Uint8Array[] = [];
const whole = (samples: Float32Array) => { const out = new Int16Array(samples.length); for (let index = 0; index < samples.length; index++) out[index] = Math.max(-1, Math.min(1, samples[index])) * 32767; return out; };
const STEP = 1152 * 64;
scope.onmessage = ({ data }) => {
  try {
    if (data.type === 'start') { encoder = new Mp3Encoder(2, data.rate, 320); pieces = []; return; }
    if (!encoder) return;
    if (data.type === 'sound') {
      const left = whole(data.left), right = whole(data.right);
      for (let at = 0; at < left.length; at += STEP) { const bytes = encoder.encodeBuffer(left.subarray(at, at + STEP), right.subarray(at, at + STEP)); if (bytes.length) pieces.push(new Uint8Array(bytes)); }
      scope.postMessage({ type: 'taken' });
    } else {
      const last = encoder.flush(); if (last.length) pieces.push(new Uint8Array(last));
      scope.postMessage({ type: 'done', pieces }, pieces.map(piece => piece.buffer as ArrayBuffer)); encoder = null; pieces = [];
    }
  } catch (error) { scope.postMessage({ type: 'failed', error: error instanceof Error ? error.message : String(error) }); }
};
