import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_SONGS, demoSong } from '../src/song/open';
import { apart, keyName, keyOf, moved, shiftToward } from '../src/mix/key';
import { movedBar, movedNote, trackOf } from '../src/mix/track';
import { gainAt, gentleOrder, joinFor, newEntry, planOf, type Entry, type JoinStyle, type MixSet } from '../src/mix/plan';
import { Limiter, gainFor, loudness, type Stereo } from '../src/mix/level';

const songs = new Map(DEMO_SONGS.map(({ id }) => [id, trackOf({ project: demoSong(id), samples: [] })]));
const song = (id: string) => songs.get(id)!;
const setOf = (ids: string[], style?: JoinStyle, bars = 16): MixSet => {
  const entries: Entry[] = [];
  for (const id of ids) entries.push(newEntry(song(id), entries[entries.length - 1]));
  return { entries, joins: entries.slice(1).map((next, index) => (style ? { style, bars } : joinFor(entries[index], next))) };
};
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('a key is found from the notes, and two semitones are always enough to bring two songs together', () => {
  const scale = (notes: number[]) => ({ notes: notes.map((midi, index) => ({ midi, start: index, end: index + (index ? 0.5 : 1.5), velocity: 1, lane: 0, index, seed: 0 })) });
  assert.equal(keyName(keyOf(scale([60, 64, 67, 60, 65, 69, 67, 71, 62, 60]))!), 'C major');
  assert.equal(keyName(keyOf(scale([57, 60, 64, 57, 62, 65, 64, 68, 59, 57]))!), 'A minor');
  assert.equal(keyOf({ notes: [] }), null);
  assert.equal(apart({ tonic: 0, minor: false }, { tonic: 9, minor: true }), 0);
  assert.equal(apart({ tonic: 0, minor: false }, { tonic: 7, minor: false }), 1);
  assert.equal(apart({ tonic: 0, minor: false }, { tonic: 6, minor: false }), 6);
  for (let a = 0; a < 24; a++) for (let b = 0; b < 24; b++) {
    const from = { tonic: a % 12, minor: a > 11 }, to = { tonic: b % 12, minor: b > 11 };
    assert.ok(apart(moved(from, shiftToward(from, to)), to) <= 1);
  }
  for (const [id, track] of songs) console.log(`# ${id}: ${track.key ? keyName(track.key) : 'none'}, ${track.project.tempo} BPM, bass ${track.bass.join()}`);
});
test('a song moved in key keeps everything but its pitches', () => {
  assert.equal(movedNote('C4', 2), 'D4'); assert.equal(movedNote('C4', -1), 'B3');
  const track = song('velvet-filter'), bar = track.bars[40], back = movedBar(movedBar(bar, 2), -2);
  const shape = (scene: typeof bar) => Object.values(scene.lanes).map(steps => steps.map(step => [step.active, step.note ? movedNote(movedNote(step.note, 12), -12) : '', step.velocity, step.length]));
  assert.deepEqual(shape(back), shape(bar));
  assert.equal(movedBar(bar, 0), bar);
});
test('the bars two songs share fall at the same moments, at one tempo sliding from the first to the second', () => {
  const plan = planOf(setOf(['velvet-filter', 'copper-meridian'], 'blend', 16)), [a, b] = plan.pieces, [join] = plan.joins;
  near(b.start, join.start); near(a.start + a.seconds, join.end);
  const shared = a.times.slice(-16);
  shared.forEach((time, at) => { near(a.start + time.start, b.start + b.times[at].start); near(time.duration, b.times[at].duration); });
  assert.equal(join.tempoFrom, 124); assert.equal(join.tempoTo, 116);
  const tempos = shared.map(time => 240 / time.duration);
  assert.ok(tempos.every((tempo, at) => !at || tempo < tempos[at - 1]) && tempos[0] < 124 && tempos[15] > 116);
  near(plan.seconds, b.start + b.seconds);
});
test('there is never more than one kick or one bass at once in a blend, and never none for long', () => {
  const set = setOf(['velvet-filter', 'copper-meridian'], 'blend', 16), plan = planOf(set), [a, b] = plan.pieces;
  const kick = (scene: (typeof a.bars)[0]) => scene.drums.kick!.steps.some(Boolean), bass = (scene: (typeof a.bars)[0], entry: number) => set.entries[entry].track.bass.some(id => scene.lanes[id]?.some(step => step.active));
  for (let at = 0; at < 16; at++) {
    const from = a.bars[a.bars.length - 16 + at], to = b.bars[at];
    assert.ok(!(kick(from) && kick(to)), `kicks in bar ${at}`); assert.ok(!(bass(from, 0) && bass(to, 1)), `bass in bar ${at}`);
  }
  assert.equal(set.entries[0].track.bars.at(-1), song('velvet-filter').bars.at(-1), 'the song itself is left alone');
});
test('every style and pair of songs can be planned: pieces in order, no gap, no hole in the level', () => {
  const ids = [...songs.keys()];
  for (const style of ['blend', 'under', 'drop', 'cut'] as JoinStyle[]) for (const length of [4, 32]) {
    const plan = planOf(setOf(ids, style, length));
    plan.pieces.forEach((piece, index) => {
      const next = plan.pieces[index + 1];
      assert.ok(piece.seconds > 0 && piece.gains.every((gain, at) => !at || gain.time >= piece.gains[at - 1].time), `${style} ${index}`);
      if (!next) return;
      assert.ok(next.start > piece.start && next.start <= piece.start + piece.seconds + 1e-6, `${style} ${index}`);
      for (let time = next.start; time < piece.start + piece.seconds; time += 0.25) assert.ok(gainAt(piece.gains, time - piece.start) + gainAt(next.gains, time - next.start) >= 0.9, `${style} ${index} at ${time}`);
    });
  }
});
test('songs that count differently take turns, and far tempos are not laid over each other unasked', () => {
  const metre = planOf(setOf(['velvet-filter', 'cathedral'], 'blend', 8));
  assert.equal(metre.joins[0].style, 'drop'); assert.match(metre.joins[0].note!, /count their bars differently/);
  assert.equal(joinFor(newEntry(song('rubber-chicken')), newEntry(song('concrete-canopy'))).style, 'drop');
  assert.equal(joinFor(newEntry(song('velvet-filter')), newEntry(song('paper-clicks'))).style, 'blend');
});
test('one bar of a song, and one song alone, can be planned', () => {
  const one = newEntry(song('velvet-filter')), short = { ...one, from: 20, to: 21 };
  assert.equal(planOf({ entries: [one], joins: [] }).joins.length, 0);
  for (const style of ['blend', 'under', 'drop', 'cut'] as JoinStyle[]) { const plan = planOf({ entries: [one, short, one], joins: [{ style, bars: 16 }, { style, bars: 16 }] }); assert.ok(plan.seconds > one.track.score.seconds); }
  assert.deepEqual(planOf({ entries: [], joins: [] }), { pieces: [], joins: [], seconds: 0 });
});
test('a gentle order never jumps back', () => {
  const tracks = [...songs.values()], order = gentleOrder(tracks);
  assert.deepEqual([...order].sort((a, b) => a - b), tracks.map((_, index) => index));
  const leap = (list: number[]) => list.slice(1).reduce((sum, index, at) => sum + Math.abs(Math.log2(tracks[index].project.tempo / tracks[list[at]].project.tempo)), 0);
  assert.ok(leap(order) < leap(tracks.map((_, index) => index)) / 2);
});
test('loudness is measured as the standard says, and a quiet song is turned up', () => {
  const rate = 48000, tone = (level: number): Stereo => { const channel = Float32Array.from({ length: rate * 4 }, (_, index) => level * Math.sin(2 * Math.PI * 997 * index / rate)); return [channel, channel]; };
  // A full-scale 997 Hz tone in one channel is -3.01 LUFS, so in both it is 0.
  near(loudness(tone(1), rate), 0, 0.05); near(loudness(tone(0.1), rate), -20, 0.05);
  assert.equal(loudness([new Float32Array(rate), new Float32Array(rate)], rate), -Infinity);
  assert.equal(gainFor(-Infinity), 1); near(gainFor(-17), 10 ** (3 / 20), 1e-9);
});
test('the limiter keeps every sample under its ceiling, loses none, and leaves quiet sound alone', () => {
  const rate = 44100, loud = Float32Array.from({ length: 30000 }, (_, index) => (index > 9000 && index < 12000 ? 1.7 : 0.3) * Math.sin(index / 9)), quiet = loud.map(value => value * 0.3);
  const run = (channel: Float32Array, size: number) => { const limiter = new Limiter(rate), out: number[] = []; for (let at = 0; at < channel.length; at += size) out.push(...limiter.push([channel.slice(at, at + size), channel.slice(at, at + size)])[0]); out.push(...limiter.finish()[0]); return out; };
  const held = run(loud, 4096);
  assert.equal(held.length, loud.length); assert.ok(held.every(value => Math.abs(value) <= 0.8901));
  run(quiet, 777).forEach((value, index) => near(value, quiet[index], 1e-7));
  run(loud, 100).forEach((value, index) => near(value, held[index], 1e-6));
});
