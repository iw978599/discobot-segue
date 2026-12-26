import { scoreOf, type Hit, type Lane, type Note, type Score, type Section } from '../song/score';
import type { MixSet, Plan } from './plan';

// The notes of a whole mix, at the times they are heard in it: what Mirrorball draws. Songs share their lanes by
// place, the first lane of each song being one colour, because no picture has room for forty.
const COLOURS = ['red', 'blue', 'green', 'violet', 'teal', 'pink'];
export function mixScore(set: MixSet, plan: Plan): Score {
  const lanes: Lane[] = [], notes: Note[] = [], hits: Hit[] = [], sections: Section[] = [], bars: number[] = [], beats: number[] = [];
  plan.pieces.forEach((piece, index) => {
    const { track } = set.entries[piece.entry], score = scoreOf(track.project, piece.bars), next = plan.pieces[index + 1], join = plan.joins[index], before = plan.joins[index - 1];
    score.lanes.forEach((lane, place) => {
      const shared = lanes[place];
      lanes[place] = shared ? { ...shared, low: Math.min(shared.low, lane.low), high: Math.max(shared.high, lane.high), count: shared.count + lane.count } : { ...lane, id: place + 1, name: `Part ${place + 1}` };
    });
    for (const note of score.notes) notes.push({ ...note, start: note.start + piece.start, end: note.end + piece.start });
    for (const hit of score.hits) hits.push({ ...hit, time: hit.time + piece.start });
    // Two songs that overlap change places half way through, which is where the next one takes the beat.
    const change = (at: typeof join) => (at.style === 'blend' || at.style === 'under' ? (at.start + at.end) / 2 : at.end);
    const start = before ? change(before) : 0, end = join ? change(join) : plan.seconds;
    sections.push({ start, end, name: track.title, color: COLOURS[index % COLOURS.length], sceneId: `song-${index}`, index, bars: piece.bars.length });
    // Shared bars are counted once.
    const until = next ? next.start - piece.start - 1e-6 : Infinity;
    bars.push(...score.bars.filter(time => time < until).map(time => time + piece.start)); beats.push(...score.beats.filter(time => time < until).map(time => time + piece.start));
  });
  notes.sort((a, b) => a.start - b.start || a.lane - b.lane || a.midi - b.midi); notes.forEach((note, index) => { note.index = note.seed = index; });
  hits.sort((a, b) => a.time - b.time); hits.forEach((hit, index) => { hit.index = hit.seed = index; });
  const titles = set.entries.map(entry => entry.track.title);
  return {
    title: titles.length > 1 ? `${titles[0]} to ${titles[titles.length - 1]}` : titles[0], tempo: set.entries[0].track.project.tempo, seconds: plan.seconds, lanes, notes, hits, sections, bars, beats,
    low: lanes.length ? Math.min(...lanes.map(lane => lane.low)) : 48, high: lanes.length ? Math.max(...lanes.map(lane => lane.high)) : 72,
  };
}
