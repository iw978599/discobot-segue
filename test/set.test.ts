import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openWanted, readSet, writeSet } from '../src/set';
import { gainAt, joinFor, newEntry, planOf, type Entry, type JoinStyle, type MixSet } from '../src/mix/plan';
import { aroundJoin } from '../src/mix/mixdown';
import { trackOf } from '../src/mix/track';
import { mixScore } from '../src/mix/mixScore';
import { openDemo } from '../src/song/sources';

const make = async (ids: string[]): Promise<MixSet> => {
  const entries: Entry[] = [];
  for (const id of ids) entries.push(newEntry(trackOf(await openDemo(id)), entries.at(-1)));
  return { entries, joins: entries.slice(1).map((next, index) => joinFor(entries[index], next)) };
};
test('a set comes back from its own link: songs, bars, keys and joins', async () => {
  const set = await make(['velvet-filter', 'copper-meridian', 'the-sky-opens']);
  set.entries[0].from = 8; set.joins[0] = { style: 'under', bars: 32 };
  const text = writeSet(set), back = await openWanted(readSet(text));
  assert.match(text, /^[\w.~!-]+$/);
  assert.equal(back.lost, 0);
  assert.deepEqual(back.entries.map(({ track, from, to, shift }) => [track.title, from, to, shift]), set.entries.map(({ track, from, to, shift }) => [track.title, from, to, shift]));
  assert.deepEqual(back.joins, set.joins);
  assert.ok(set.entries[2].to < set.entries[2].track.bars.length, 'a very long song ends where it can be rendered');
});
test('a link made by hand cannot ask for what is not there', async () => {
  for (const bad of ['', '!!!', 'demo~x', 'demo~velvet-filter.a.b.c', 'http~x.0.1.0', 'demo~<b>.0.1.0', '.....']) assert.deepEqual(readSet(bad), [], bad);
  assert.equal(readSet(Array(99).fill('demo~cathedral.0.4.0').join('!')).length, 24);
  const odd = await openWanted(readSet('demo~nothing.0.4.0.b8!demo~cathedral.900.-4.9.z99'));
  assert.equal(odd.lost, 1); assert.equal(odd.entries.length, 1);
  const [{ from, to, shift, track }] = odd.entries; assert.ok(from >= 0 && to > from && to <= track.bars.length && shift === 2);
});
test('a join heard on its own is the same join as in the mix', async () => {
  const set = await make(['velvet-filter', 'copper-meridian', 'paper-clicks']);
  for (const style of ['blend', 'under', 'drop', 'cut'] as JoinStyle[]) for (const index of [0, 1]) {
    set.joins[index] = { style, bars: 8 };
    const whole = planOf(set), { plan } = aroundJoin(set, index), [a, b] = plan.pieces, skip = whole.pieces[index].start + whole.pieces[index].seconds - a.seconds;
    assert.equal(a.start, 0);
    assert.ok(Math.abs(b.start + skip - whole.pieces[index + 1].start) < 1e-6);
    assert.deepEqual(a.bars, whole.pieces[index].bars.slice(-a.bars.length)); assert.deepEqual(b.bars, whole.pieces[index + 1].bars.slice(0, b.bars.length));
    for (let time = 0; time < plan.seconds; time += 0.5) for (const [near, far] of [[a, whole.pieces[index]], [b, whole.pieces[index + 1]]]) if (time >= near.start && time < near.start + near.seconds) assert.ok(Math.abs(gainAt(near.gains, time - near.start) - gainAt(far.gains, time + skip - far.start)) < 1e-6, `${style} ${time}`);
    assert.ok(plan.seconds < 60, `${plan.seconds} s`);
  }
});
test('the notes of a mix are the notes that are played in it, song after song', async () => {
  const set = await make(['velvet-filter', 'copper-meridian', 'paper-clicks']), plan = planOf(set), score = mixScore(set, plan);
  assert.deepEqual(score.sections.map(section => section.name), ['Velvet Filter', 'Copper Meridian', 'Paper Clicks']);
  score.sections.forEach((section, index) => assert.ok(section.end > section.start && Math.abs(section.end - (score.sections[index + 1]?.start ?? score.seconds)) < 1e-6));
  assert.ok(score.bars.every((time, index) => !index || time > score.bars[index - 1] + 0.5), 'no bar twice');
  assert.ok(score.notes.every(note => note.lane < score.lanes.length && note.start >= 0 && note.start <= score.seconds + 0.5));
  // In a blend one kick is heard at a time, so no two fall together.
  const kicks = score.hits.filter(hit => hit.row === 'kick'); assert.ok(kicks.length > 300);
  assert.ok(kicks.every((hit, index) => !index || hit.time - kicks[index - 1].time > 0.02));
  // Moved a tone up, the second song's notes are drawn a tone up.
  const alone = { entries: [{ ...set.entries[1], shift: 0 }], joins: [] }, moved = { entries: [{ ...set.entries[1], shift: 2 }], joins: [] };
  assert.equal(mixScore(moved, planOf(moved)).low, mixScore(alone, planOf(alone)).low + 2);
});
