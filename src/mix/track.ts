import type { Scene } from '@discobot/engine';
import type { ProjectState } from '@app/services/localService';
import { barSteps, barTicks } from '@app/services/patternLength';
import { noteNameToMidi } from '@app/utils/midiExport';
import type { Opened } from '../song/sources';
import { heardBars, scoreOf, type Score } from '../song/score';
import { keyOf, type Key } from './key';

// A song as a mix sees it: its bars, where its sections begin, its key, and which of its lanes is the bass.
export interface Section { bar: number; bars: number; name: string; color?: string }
export interface Track {
  title: string; by?: string;
  opened: Opened; project: ProjectState; score: Score;
  bars: Scene[]; sections: Section[];
  key: Key | null; bass: number[];
  // A song with recordings on its timeline cannot change key: they would stay where they are.
  fixed: boolean;
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
export function trackOf(opened: Opened): Track {
  const { project } = opened, score = scoreOf(project), bars = heardBars(project);
  let bar = 0;
  const sections = score.sections.map(section => { const start = bar; bar += section.bars; return { bar: start, bars: section.bars, name: section.name, color: section.color }; });
  const pitches = score.lanes.map((lane, index) => ({ id: lane.id, middle: middle(score.notes.filter(note => note.lane === index).map(note => note.midi)) })).filter(lane => lane.middle !== undefined);
  // Everything that lives below the C under middle C is bass. A song with none there has its lowest lane.
  const low = pitches.filter(lane => lane.middle < 48), lowest = [...pitches].sort((a, b) => a.middle - b.middle)[0];
  const bass = (low.length ? low : lowest && lowest.middle < 60 && pitches.length > 1 ? [lowest] : []).map(lane => lane.id);
  return { title: project.name, ...(opened.by ? { by: opened.by } : {}), opened, project, score, bars, sections, key: keyOf(score), bass, fixed: (project.audioTracks ?? []).some(track => track.clips.length > 0) };
}

export const tempoAt = (track: Track, bar: number) => { const scene = track.bars[Math.max(0, Math.min(track.bars.length - 1, bar))]; return scene.tempo ?? track.project.tempo; };
export const metreAt = (track: Track, bar: number) => barSteps(track.bars[bar]?.signature);
export const ticksBefore = (track: Track, bar: number) => track.bars.slice(0, bar).reduce((sum, scene) => sum + barTicks(scene.signature), 0);

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function movedNote(note: string, by: number): string {
  const midi = noteNameToMidi(note);
  if (midi === null || midi === undefined || !by) return note;
  const next = Math.max(0, Math.min(127, midi + by));
  return `${NAMES[next % 12]}${Math.floor(next / 12) - 1}`;
}
export const movedBar = (scene: Scene, by: number): Scene => (by ? {
  ...scene, lanes: Object.fromEntries(Object.entries(scene.lanes).map(([id, steps]) => [id, steps.map(step => ({ ...step, ...(step.note ? { note: movedNote(step.note, by) } : {}), ...(step.notes ? { notes: step.notes.map(note => movedNote(note, by)) } : {}) }))])),
} : scene);
