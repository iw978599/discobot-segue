import type { Scene } from '@discobot/engine';
import { barTicks, barTimes, type BarTime } from '@app/services/patternLength';
import { barTickScales } from '@app/services/tempoRamp';
import { drumRowsOf } from '@app/services/drumKits';
import { apart, moved, shiftToward } from './key';
import { metreAt, movedBar, tempoAt, type Track } from './track';

// A set is songs in order and what happens between them. The plan is that worked out: which bars of each
// song play, at what tempo, with which parts, and when. Everything here is numbers; no sound is made.

export type JoinStyle = 'blend' | 'under' | 'drop' | 'cut';
export const JOIN_STYLES: Array<{ id: JoinStyle; name: string; says: string }> = [
  { id: 'blend', name: 'Blend', says: 'Both play. Half way, the kick and bass change hands.' },
  { id: 'under', name: 'Beat First', says: 'The next song\'s drums come in under this one\'s tune.' },
  { id: 'drop', name: 'Drop', says: 'This song loses its beat, then the next one lands whole.' },
  { id: 'cut', name: 'Cut', says: 'The next song starts on the next bar.' },
];
export const JOIN_LENGTHS = [4, 8, 16, 32];
export interface Join { style: JoinStyle; bars: number }
// `from` and `to` are bars of the song, the second one past the end. `shift` is in semitones.
export interface Entry { track: Track; from: number; to: number; shift: number }
export interface MixSet { entries: Entry[]; joins: Join[] }

export interface Piece {
  entry: number;
  bars: Scene[]; times: BarTime[];
  // Seconds into the mix it starts, how long its bars last, and its level at seconds into itself.
  start: number; seconds: number;
  gains: Array<{ time: number; gain: number }>;
}
export interface PlannedJoin extends Join { start: number; end: number; tempoFrom: number; tempoTo: number; apart: number | null; note?: string }
export interface Plan { pieces: Piece[]; joins: PlannedJoin[]; seconds: number }

// Songs further apart in tempo than this are not laid over each other unless asked: one would have to rush.
export const NEAR = 1.12;
export const joinFor = (a: Entry, b: Entry): Join => {
  const from = tempoAt(a.track, a.to - 1), to = tempoAt(b.track, b.from), ratio = Math.max(from, to) / Math.min(from, to);
  const room = Math.floor(Math.min(a.to - a.from, b.to - b.from) / 3), bars = [...JOIN_LENGTHS].reverse().find(length => length <= Math.min(16, room)) ?? 4;
  return ratio <= NEAR && metreAt(a.track, a.to - 1) === metreAt(b.track, b.from) ? { style: 'blend', bars } : { style: 'drop', bars: Math.min(bars, 8) };
};

// A bar with some of its parts silent.
export function without(scene: Scene, track: Track, parts: { drums?: 'all' | 'kick'; bass?: boolean; rest?: boolean }): Scene {
  const drop = (id: number) => (track.bass.includes(id) ? parts.bass : parts.rest) === true;
  const lanes = Object.fromEntries(Object.entries(scene.lanes).map(([id, steps]) => [id, drop(Number(id)) ? [] : steps]));
  if (!parts.drums) return { ...scene, lanes };
  const drums = Object.fromEntries(Object.entries(scene.drums).map(([row, pattern]) => [row, parts.drums === 'all' || row === 'kick' ? { ...pattern, steps: pattern!.steps.map(() => false) } : pattern])) as Scene['drums'];
  return { ...scene, lanes, drums };
}
const steady = (scene: Scene, tempo: number): Scene => { const { rampBar: _ramp, tempoTo: _to, ...rest } = scene as Scene & { rampBar?: unknown; tempoTo?: number }; return { ...rest, tempo } as Scene; };
const timesOf = (bars: Scene[], tempo: number) => barTimes(
  bars.map(bar => bar.signature), 240 / tempo, bars.map(bar => (bar.tempo ? tempo / bar.tempo : 1)),
  bars.map(bar => (bar.rampBar ? barTickScales(bar, tempo, bar.rampBar[0], bar.rampBar[1], barTicks(bar.signature)) : undefined)),
);
const lasts = (times: BarTime[]) => { const last = times[times.length - 1]; return last ? last.start + last.duration : 0; };

export function planOf(set: MixSet): Plan {
  const { entries } = set;
  const joins = entries.slice(1).map((next, index): PlannedJoin => {
    const now = entries[index], asked = set.joins[index] ?? joinFor(now, next);
    // Two joins never share a bar, so a short song keeps a third of itself between them.
    const room = Math.max(1, Math.floor(Math.min(now.to - now.from, next.to - next.from) / 3));
    let bars = Math.min(asked.bars, room), style = asked.style, note: string | undefined;
    if (bars < asked.bars) note = `Shortened to ${bars} ${bars === 1 ? 'bar' : 'bars'}: one of the songs is short.`;
    if (style === 'blend' || style === 'under') {
      const same = Array.from({ length: bars }, (_, at) => metreAt(now.track, now.to - bars + at) === metreAt(next.track, next.from + at));
      if (!same.every(Boolean)) { style = 'drop'; note = 'These songs count their bars differently here, so they take turns instead of overlapping.'; }
    }
    const a = now.track.key && moved(now.track.key, now.shift), b = next.track.key && moved(next.track.key, next.shift);
    return { style, bars: style === 'cut' ? 0 : bars, start: 0, end: 0, tempoFrom: tempoAt(now.track, now.to - (style === 'cut' || style === 'drop' ? 1 : bars + 1)), tempoTo: tempoAt(next.track, next.from + (style === 'cut' || style === 'drop' ? 0 : bars)), apart: a && b ? apart(a, b) : null, ...(note ? { note } : {}) };
  });

  const pieces: Piece[] = [];
  let start = 0;
  entries.forEach((entry, index) => {
    const { track } = entry, before = joins[index - 1], after = joins[index], count = entry.to - entry.from;
    const over = (join?: PlannedJoin) => (join && (join.style === 'blend' || join.style === 'under') ? join.bars : 0);
    const bars = track.bars.slice(entry.from, entry.to).map((scene, at) => {
      let bar = movedBar(scene, entry.shift);
      // The bars two songs share go from one's tempo to the other's in even steps, the same in both.
      const shared = (join: PlannedJoin, place: number) => steady(bar, join.tempoFrom + (join.tempoTo - join.tempoFrom) * (place + 0.5) / join.bars);
      if (before && at < over(before)) {
        bar = shared(before, at);
        if (at < Math.ceil(before.bars / 2)) bar = without(bar, track, before.style === 'blend' ? { drums: 'kick', bass: true } : { bass: true, rest: true });
      }
      const left = count - at;
      if (after && left <= over(after)) {
        const place = after.bars - left;
        bar = shared(after, place);
        if (after.style === 'under') bar = without(bar, track, { drums: 'all', bass: place >= Math.ceil(after.bars / 2) });
        else if (place >= Math.ceil(after.bars / 2)) bar = without(bar, track, { drums: 'kick', bass: true });
      } else if (after?.style === 'drop' && left <= after.bars) {
        bar = without(bar, track, left === 1 ? { drums: 'all', bass: true } : left <= Math.ceil(after.bars / 2) ? { drums: 'kick', bass: true } : { drums: 'kick' });
      }
      return bar;
    });
    const times = timesOf(bars, track.project.tempo), seconds = lasts(times);
    const gains = [{ time: 0, gain: 1 }];
    if (before && over(before) > 1) {
      const half = times[Math.ceil(before.bars / 2)]?.start ?? seconds;
      gains[0].gain = before.style === 'blend' ? 0.25 : 0.7;
      gains.push({ time: half, gain: 1 });
    }
    if (after && over(after) > 0) { const from = times[count - Math.floor(after.bars / 2) - (after.bars === 1 ? 1 : 0)]?.start ?? 0; if (from > (gains[gains.length - 1]?.time ?? 0)) gains.push({ time: from, gain: 1 }); gains.push({ time: seconds, gain: 0 }); }
    pieces.push({ entry: index, bars, times, start, seconds, gains });
    if (after) {
      const shared = over(after) ? times[count - over(after)].start : seconds;
      after.start = start + (after.style === 'drop' ? times[count - after.bars].start : shared); after.end = start + seconds;
      start += shared;
    }
  });
  const last = pieces[pieces.length - 1];
  return { pieces, joins, seconds: last ? last.start + last.seconds : 0 };
}

export const gainAt = (gains: Piece['gains'], time: number): number => {
  if (time <= gains[0].time) return gains[0].gain;
  for (let index = 1; index < gains.length; index++) {
    const from = gains[index - 1], to = gains[index];
    // Along a quarter of a circle, so that one song leaving and one arriving add up to a steady loudness.
    if (time < to.time) return Math.sqrt(from.gain ** 2 + (to.gain ** 2 - from.gain ** 2) * (time - from.time) / (to.time - from.time));
  }
  return gains[gains.length - 1].gain;
};

// Whether a song uses any drums at all in a bar: a join is best where the next song has a beat to give.
export const beats = (scene: Scene, track: Track) => drumRowsOf(track.project.drumState).some(row => scene.drums[row]?.steps.some(Boolean) && !scene.mutes?.drums?.[row]?.muted);

// Discobot renders eight minutes at a time. A longer song ends, until told otherwise, at the last section that fits.
export const MOST_SECONDS = 470;
export const fits = (track: Track, from: number, to: number) => track.score.bars[to] - track.score.bars[from] <= MOST_SECONDS;
const endOf = (track: Track) => (fits(track, 0, track.bars.length) ? track.bars.length : Math.max(1, ...track.sections.map(section => section.bar + section.bars).filter(bar => fits(track, 0, bar))));

export const newEntry = (track: Track, before?: Entry): Entry => ({
  track, from: 0, to: endOf(track),
  shift: before?.track.key && track.key && !track.fixed ? shiftToward(track.key, moved(before.track.key, before.shift)) : 0,
});
// An order that goes gently: always on to the nearest song left, by tempo first and key second, from the slowest.
export function gentleOrder(tracks: Track[]): number[] {
  const left = tracks.map((_, index) => index).sort((a, b) => tracks[a].project.tempo - tracks[b].project.tempo), order = left.splice(0, 1);
  while (left.length) {
    const last = tracks[order[order.length - 1]];
    const far = (index: number) => { const next = tracks[index]; return Math.abs(Math.log2(next.project.tempo / last.project.tempo)) * 24 + (last.key && next.key ? apart(last.key, next.key) * 0.5 : 1); };
    left.sort((a, b) => far(a) - far(b));
    order.push(left.shift()!);
  }
  return order;
}
