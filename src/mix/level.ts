// How loud a song sounds, and holding a mix under full scale. Plain arithmetic on samples.
export type Stereo = [Float32Array, Float32Array];

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }
// The two filters of ITU-R BS.1770, worked out for any rate: a lift of the highs, then a cut of the lows.
function weighting(rate: number): Biquad[] {
  const shelf = (() => {
    const k = Math.tan(Math.PI * 1681.974450955533 / rate), q = 0.7071752369554196, high = 10 ** (3.999843853973347 / 20), band = high ** 0.4996667741545416, a0 = 1 + k / q + k * k;
    return { b0: (high + band * k / q + k * k) / a0, b1: 2 * (k * k - high) / a0, b2: (high - band * k / q + k * k) / a0, a1: 2 * (k * k - 1) / a0, a2: (1 - k / q + k * k) / a0 };
  })();
  const k = Math.tan(Math.PI * 38.13547087602444 / rate), q = 0.5003270373238773, a0 = 1 + k / q + k * k;
  return [shelf, { b0: 1, b1: -2, b2: 1, a1: 2 * (k * k - 1) / a0, a2: (1 - k / q + k * k) / a0 }];
}
// Loudness in LUFS of the whole, with its silences left out. -Infinity for silence.
export function loudness(sound: Stereo, rate: number): number {
  const block = Math.round(rate * 0.1), blocks = Math.floor(sound[0].length / block), power = new Float64Array(blocks);
  for (const channel of sound) {
    const filters = weighting(rate).map(filter => ({ ...filter, x1: 0, x2: 0, y1: 0, y2: 0 }));
    for (let at = 0; at < blocks; at++) {
      let sum = 0;
      for (let index = at * block, end = index + block; index < end; index++) {
        let value = channel[index];
        for (const f of filters) { const out = f.b0 * value + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2; f.x2 = f.x1; f.x1 = value; f.y2 = f.y1; f.y1 = out; value = out; }
        sum += value * value;
      }
      power[at] += sum / block;
    }
  }
  const windows: number[] = [];
  for (let at = 0; at + 4 <= blocks; at++) windows.push((power[at] + power[at + 1] + power[at + 2] + power[at + 3]) / 4);
  const level = (value: number) => -0.691 + 10 * Math.log10(value), mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
  const heard = windows.filter(value => value > 0 && level(value) > -70);
  if (!heard.length) return -Infinity;
  const floor = level(mean(heard)) - 10;
  return level(mean(heard.filter(value => level(value) > floor)));
}
export const TARGET = -14;
export const gainFor = (level: number) => (Number.isFinite(level) ? 10 ** (Math.max(-9, Math.min(6, TARGET - level)) / 20) : 1);

// Holds a peak under the ceiling by turning down just before it, and lets go slowly. Takes the sound piece by
// piece and hands it back `ahead` samples late; `finish` hands over the last of it.
export class Limiter {
  private readonly ahead: number; private readonly release: number;
  private held: Stereo; private gain = 1;
  constructor(rate: number, private readonly ceiling = 0.89) { this.ahead = Math.round(rate * 0.004); this.release = 1 - Math.exp(-1 / (rate * 0.12)); this.held = [new Float32Array(0), new Float32Array(0)]; }
  push(piece: Stereo): Stereo { return this.run(piece, false); }
  finish(): Stereo { return this.run([new Float32Array(0), new Float32Array(0)], true); }
  private run(piece: Stereo, last: boolean): Stereo {
    const join = (side: 0 | 1) => { const all = new Float32Array(this.held[side].length + piece[side].length); all.set(this.held[side]); all.set(piece[side], this.held[side].length); return all; };
    const left = join(0), right = join(1), count = last ? left.length : Math.max(0, left.length - this.ahead), need = new Float32Array(left.length);
    for (let index = 0; index < left.length; index++) { const peak = Math.max(Math.abs(left[index]), Math.abs(right[index])); need[index] = peak > this.ceiling ? this.ceiling / peak : 1; }
    // The least gain wanted in the next few milliseconds, kept as a queue of places so each is looked at once.
    const queue = new Int32Array(left.length); let head = 0, tail = 0, next = 0;
    const out: Stereo = [new Float32Array(count), new Float32Array(count)];
    for (let index = 0; index < count; index++) {
      for (const end = Math.min(left.length, index + this.ahead + 1); next < end; next++) { while (tail > head && need[queue[tail - 1]] >= need[next]) tail--; queue[tail++] = next; }
      while (queue[head] < index) head++;
      const want = need[queue[head]];
      this.gain = want < this.gain ? Math.min(need[index], this.gain + (want - this.gain) * 0.04) : this.gain + (want - this.gain) * this.release;
      if (this.gain > need[index]) this.gain = need[index];
      out[0][index] = left[index] * this.gain; out[1][index] = right[index] * this.gain;
    }
    this.held = [left.slice(count), right.slice(count)];
    return out;
  }
}
