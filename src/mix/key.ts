import type { Score } from '../song/score';

// What key a song is in, worked out from its notes, and how far one key is from another.

export interface Key { tonic: number; minor: boolean }
const NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const keyName = (key: Key) => `${NAMES[key.tonic]} ${key.minor ? 'minor' : 'major'}`;
export const moved = (key: Key, by: number): Key => ({ ...key, tonic: ((key.tonic + by) % 12 + 12) % 12 });

// How much each note of the scale is leaned on, from the first note up: Krumhansl and Kessler's listening tests.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const likeness = (a: number[], b: number[]) => {
  const mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length, ma = mean(a), mb = mean(b);
  const top = a.reduce((sum, value, index) => sum + (value - ma) * (b[index] - mb), 0);
  const size = Math.sqrt(a.reduce((sum, value) => sum + (value - ma) ** 2, 0) * b.reduce((sum, value) => sum + (value - mb) ** 2, 0));
  return size ? top / size : 0;
};
export function keyOf(score: Pick<Score, 'notes'>): Key | null {
  const weight = Array(12).fill(0) as number[];
  for (const note of score.notes) weight[((note.midi % 12) + 12) % 12] += Math.min(2, note.end - note.start) * note.velocity;
  if (!weight.some(Boolean)) return null;
  let best: Key | null = null, most = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) for (const minor of [false, true]) {
    const found = likeness((minor ? MINOR : MAJOR).map((_, step) => weight[(tonic + step) % 12]), minor ? MINOR : MAJOR);
    if (found > most) { most = found; best = { tonic, minor }; }
  }
  return best;
}

// Steps round the circle of fifths between two keys, 0 to 6. A minor key stands where its relative major does.
// Keys 0 or 1 apart share all their notes or all but one, and can sound at the same time.
const place = (key: Key) => (key.tonic + (key.minor ? 3 : 0)) * 7 % 12;
export function apart(a: Key, b: Key): number { const steps = Math.abs(place(a) - place(b)); return Math.min(steps, 12 - steps); }
// The least a song has to move, in semitones, to sit well beside another. Two are always enough.
export function shiftToward(from: Key, to: Key): number {
  return [0, 1, -1, 2, -2].find(by => apart(moved(from, by), to) <= 1) ?? 0;
}
