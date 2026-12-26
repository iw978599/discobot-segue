import { EXPORT_RATE } from '@app/services/wavExport';
import { readySound, renderBars, type Missing, type Ready } from '../song/sound';
import { gainAt, planOf, type MixSet, type Plan } from './plan';
import { Limiter, gainFor, loudness, type Stereo } from './level';
import { ticksBefore, type Track } from './track';
import type { FromMp3, ToMp3 } from './mp3Worker';

// The plan made into sound. Songs are rendered one after another and what is finished is handed on at once, so
// a long mix never has to be held whole.
const RATE = EXPORT_RATE;
const ready = new WeakMap<Track, Promise<Ready>>(), levels = new WeakMap<Track, number>();
const readied = (track: Track) => { let found = ready.get(track); if (!found) { found = readySound(track.project, track.opened.samples); ready.set(track, found); found.catch(() => ready.delete(track)); } return found; };
export const missingFrom = async (track: Track): Promise<Missing> => (await readied(track)).missing;

export class Stopped extends Error { constructor() { super('Stopped.'); } }
export interface Making { onProgress(fraction: number, entry: number): void; onSound(sound: Stereo): void | Promise<void>; signal?: AbortSignal }

// The browser's half of a render cannot be called off, so a mix that is stopped leaves it to finish unheard.
const orStopped = <T>(work: Promise<T>, signal?: AbortSignal): Promise<T> => (signal ? Promise.race([work, new Promise<never>((_, reject) => { if (signal.aborted) reject(new Stopped()); signal.addEventListener('abort', () => reject(new Stopped()), { once: true }); })]) : work);

export async function mixDown(set: MixSet, plan: Plan, { onProgress, onSound, signal }: Making): Promise<void> {
  // A render is half on this page (the notes) and half on the browser's own thread (the effects), so the next song
  // begins when the one before it is half done. No more than two are ever under way.
  const far = plan.pieces.map(() => 0), whole = plan.pieces.reduce((sum, piece) => sum + piece.seconds, 0), songs = new Map<number, Promise<Stereo>>();
  let current = 0;
  const begin = (index: number) => {
    const piece = plan.pieces[index];
    if (!piece || songs.has(index)) return;
    const entry = set.entries[piece.entry];
    const song = readied(entry.track).then(parts => renderBars(parts, piece.bars, piece.times, ticksBefore(entry.track, entry.from), fraction => {
      if (signal?.aborted) { if (fraction <= 0.5) throw new Stopped(); return; }
      far[index] = fraction;
      onProgress(plan.pieces.reduce((sum, other, at) => sum + far[at] * other.seconds, 0) / whole, Math.max(0, far.findIndex(done => done < 1)));
      if (fraction >= 0.5 && index === current) begin(index + 1);
    }));
    song.catch(() => undefined);
    songs.set(index, song);
  };
  const limiter = new Limiter(RATE);
  let kept: Stereo = [new Float32Array(0), new Float32Array(0)], keptAt = 0;
  for (const [index, piece] of plan.pieces.entries()) {
    if (signal?.aborted) throw new Stopped();
    current = index;
    begin(index);
    if (far[index] >= 0.5) begin(index + 1);
    const { track } = set.entries[piece.entry], from = Math.round(piece.start * RATE);
    const sound = await orStopped(songs.get(index)!, signal);
    songs.delete(index);
    // A song is as loud in one join's preview as in the whole mix, once the whole of it has been measured.
    const level = levels.get(track) ?? loudness(sound, RATE);
    if (piece.bars.length > track.bars.length / 2) levels.set(track, level);
    const loud = gainFor(level), end = from + sound[0].length;
    const next: Stereo = [0, 1].map(side => {
      const all = new Float32Array(Math.max(kept[side].length, end - keptAt)); all.set(kept[side]);
      for (let at = 0, gain = 1; at < sound[side].length; at++) {
        if (at % 32 === 0) gain = loud * gainAt(piece.gains, at / RATE);
        all[from - keptAt + at] += sound[side][at] * gain;
      }
      return all;
    }) as Stereo;
    // Nothing later can change what is before the next song's first sample.
    const until = plan.pieces[index + 1] ? Math.round(plan.pieces[index + 1].start * RATE) - keptAt : next[0].length;
    await onSound(limiter.push([next[0].slice(0, until), next[1].slice(0, until)]));
    kept = [next[0].slice(until), next[1].slice(until)]; keptAt += until;
  }
  await onSound(limiter.finish());
  onProgress(1, plan.pieces.length - 1);
}

// One join on its own: the bars either side of it, as they will be in the mix.
export function aroundJoin(set: MixSet, index: number): { set: MixSet; plan: Plan } {
  const whole = planOf(set), join = whole.joins[index], bars = Math.max(1, join.bars), [a, b] = [set.entries[index], set.entries[index + 1]];
  const near = { entries: [{ ...a, from: Math.max(a.from, a.to - bars - 4) }, { ...b, to: Math.min(b.to, b.from + (join.style === 'blend' || join.style === 'under' ? bars : 0) + 4) }], joins: [{ style: join.style, bars: join.bars }] };
  const pieces = [whole.pieces[index], whole.pieces[index + 1]], first = near.entries[0].from - a.from, last = near.entries[1].to - b.from;
  const cut = (piece: Plan['pieces'][0], from: number, to: number) => { const skip = piece.times[from].start, end = piece.times[to - 1]; return { ...piece, bars: piece.bars.slice(from, to), times: piece.times.slice(from, to).map(time => ({ ...time, start: time.start - skip })), start: piece.start + skip, seconds: end.start + end.duration - skip, gains: piece.gains.map(gain => ({ ...gain, time: gain.time - skip })) }; };
  const one = { ...cut(pieces[0], first, a.to - a.from), entry: 0 }, two = { ...cut(pieces[1], 0, last), entry: 1 }, zero = one.start;
  one.start -= zero; two.start -= zero;
  return { set: near, plan: { pieces: [one, two], joins: [{ ...join, start: join.start - zero, end: join.end - zero }], seconds: two.start + two.seconds } };
}
export async function joinSound(set: MixSet, index: number, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<AudioBuffer> {
  const { set: near, plan } = aroundJoin(set, index), parts: Stereo[] = [];
  await mixDown(near, plan, { onProgress, onSound: sound => { parts.push(sound); }, signal });
  // The last song goes on past the preview; its ring is faded rather than cut.
  const length = Math.round((plan.seconds + 0.4) * RATE), buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: RATE });
  for (const side of [0, 1]) { const channel = buffer.getChannelData(side); let at = 0; for (const part of parts) { channel.set(part[side].subarray(0, Math.max(0, length - at)), Math.min(at, length)); at += part[side].length; } for (let index = 0, fade = Math.round(RATE * 0.4); index < fade; index++) channel[length - 1 - index] *= index / fade; }
  return buffer;
}

export async function mixMp3(set: MixSet, plan: Plan, onProgress: Making['onProgress'], signal?: AbortSignal): Promise<Blob> {
  const worker = new Worker(new URL('./mp3Worker.ts', import.meta.url), { type: 'module' });
  const ask = (message: ToMp3, transfer: Transferable[] = []) => new Promise<FromMp3>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<FromMp3>) => (data.type === 'failed' ? reject(new Error(data.error)) : resolve(data));
    worker.onerror = () => reject(new Error('The MP3 could not be made in this browser.'));
    worker.postMessage(message, transfer);
  });
  try {
    worker.postMessage({ type: 'start', rate: RATE } satisfies ToMp3);
    await mixDown(set, plan, { onProgress, signal, onSound: async ([left, right]) => { if (left.length) await ask({ type: 'sound', left, right }, [left.buffer, right.buffer]); } });
    const done = await ask({ type: 'finish' });
    return new Blob((done.type === 'done' ? done.pieces : []) as BlobPart[], { type: 'audio/mpeg' });
  } finally { worker.terminate(); }
}
