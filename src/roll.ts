import type { Plan } from './mix/plan';
import { gainAt } from './mix/plan';
import type { MixSet } from './mix/plan';

// The whole mix as one print. Every song is an ink; where two play together the inks go over each other and
// make a third colour, so a join is seen before it is heard.
export const INKS = ['#ff4b6e', '#1f6bff', '#ffb800', '#00a676', '#8a4bff', '#ff7a1a'];
export const inkOf = (index: number) => INKS[index % INKS.length];

export function drawMix(canvas: HTMLCanvasElement, set: MixSet, plan: Plan) {
  const ratio = Math.min(2, devicePixelRatio || 1), width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height);
  if (!plan.seconds) return;
  const x = (seconds: number) => seconds / plan.seconds * width;
  ctx.globalCompositeOperation = 'multiply';
  plan.pieces.forEach((piece, index) => {
    const entry = set.entries[piece.entry], { track } = entry, ink = inkOf(index), from = x(piece.start), wide = x(piece.seconds);
    // The sheet of ink: as tall as the song is loud at that moment.
    ctx.fillStyle = ink; ctx.globalAlpha = 0.3; ctx.beginPath(); ctx.moveTo(from, height);
    for (let at = 0; at <= wide; at += 2) ctx.lineTo(from + at, height * (1 - gainAt(piece.gains, at / wide * piece.seconds)));
    ctx.lineTo(from + wide, height * (1 - gainAt(piece.gains, piece.seconds))); ctx.lineTo(from + wide, height); ctx.fill();
    // Its notes, high above low, and its kicks along the bottom.
    ctx.globalAlpha = 1;
    const kicks = track.score.hits.filter(hit => hit.row === 'kick').map(hit => ({ start: hit.time }));
    const { low, high } = track.score, tall = Math.max(2, height * 0.7 / Math.max(12, high - low + 1));
    piece.bars.forEach((bar, number) => {
      const time = piece.times[number], start = track.score.bars[entry.from + number], end = track.score.bars[entry.from + number + 1], stretch = time.duration / (end - start);
      const silent = new Set(track.score.lanes.map((lane, place) => (bar.lanes[lane.id]?.some(step => step.active) ? -1 : place)));
      for (const note of notesIn(track.score.notes, start, end)) if (!silent.has(note.lane)) ctx.fillRect(x(piece.start + time.start + (note.start - start) * stretch), height * 0.08 + (high - note.midi) / Math.max(1, high - low) * height * 0.66, Math.max(1, x((note.end - note.start) * stretch) - 0.4), tall);
      if (bar.drums.kick?.steps.some(Boolean)) for (const hit of notesIn(kicks, start, end)) ctx.fillRect(x(piece.start + time.start + (hit.start - start) * stretch), height * 0.86, Math.max(1, x(0.12)), height * 0.1);
    });
  });
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}
const notesIn = <T extends { start: number }>(notes: T[], start: number, end: number) => notes.filter(note => note.start >= start - 1e-6 && note.start < end - 1e-6);
