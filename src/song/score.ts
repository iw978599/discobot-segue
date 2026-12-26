import type { ProjectState } from '@app/services/localService';
import type { DrumRow } from '@discobot/engine';
import { applySceneMutes, songBars } from '@app/services/songPlayback';
import { barSteps, barTimes, beatStarts, sceneBars, timeInBar, barTicks } from '@app/services/patternLength';
import { barTickScales } from '@app/services/tempoRamp';
import { expandStepNotes } from '@app/services/noteScheduling';
import { seededRandom, swingLate } from '@app/services/drumScheduling';
import { drumHits } from '@app/services/wavExport';
import { heardDrums } from '@app/services/kitMix';
import { soundIn } from '@app/services/sceneSounds';
import { laneName } from '@app/services/lanes';
import { noteNameToMidi } from '@app/utils/midiExport';

// A song as things that happen at times: what every look draws from. Nothing here knows about
// pictures, and nothing in a look knows about Discobot's steps, scenes or swing.

// `index` is where it is in its list; `seed` is its own for good, for whatever a look varies from one to the next.
export interface Note { start: number; end: number; midi: number; velocity: number; lane: number; index: number; seed: number }
export interface Hit { time: number; row: DrumRow; family: DrumFamily; strength: number; index: number; seed: number }
export interface Section { start: number; end: number; name: string; color?: string; sceneId: string; index: number; bars: number }
export interface Lane { id: number; name: string; low: number; high: number; count: number }
export type DrumFamily = 'kick' | 'snare' | 'hat' | 'tom' | 'cymbal' | 'perc';

export interface Score {
  title: string;
  tempo: number;
  // How long the music lasts, without the tail of its echoes.
  seconds: number;
  lanes: Lane[];
  notes: Note[];
  hits: Hit[];
  sections: Section[];
  // When each bar and each beat starts, with the end of the song last.
  bars: number[];
  beats: number[];
  low: number;
  high: number;
  // Set while the song is still being played, when nobody knows how long it will be.
  live?: boolean;
}

const FAMILIES: Record<string, DrumFamily> = { kick: 'kick', snare: 'snare', clap: 'snare', closedHH: 'hat', openHH: 'hat', snare2: 'tom', ride: 'tom', crash: 'cymbal' };
export const familyOf = (row: DrumRow): DrumFamily => FAMILIES[row] ?? 'perc';

// The song's bars with what is muted in each already silent, as an export plays them.
export const heardBars = (project: ProjectState) => applySceneMutes(
  songBars(project.song, project.scenes),
  project.synths.map(synth => ({ id: synth.synthId, muted: synth.muted, solo: synth.solo })),
  project.drumKitMix,
);

// `bars` is given for a song played some other way than its own: cut short, moved in key, or with parts left out.
export function scoreOf(project: ProjectState, bars = heardBars(project)): Score {
  const tempo = project.tempo, whole = 240 / tempo;
  const times = barTimes(
    bars.map(bar => bar.signature), whole,
    bars.map(bar => (bar.tempo ? tempo / bar.tempo : 1)),
    bars.map(bar => (bar.rampBar ? barTickScales(bar, tempo, bar.rampBar[0], bar.rampBar[1], barTicks(bar.signature)) : undefined)),
  );
  const last = times[times.length - 1], seconds = last ? last.start + last.duration : 0;

  const notes: Note[] = [], lanes: Lane[] = [];
  for (const synth of project.synths) {
    // As Discobot's own export walks a lane (renderSynthBars): the same seed, so a step with a chance
    // of playing is drawn exactly when it is heard.
    const random = seededRandom(2), swing = synth.swing ? project.drumSwing : 0, lane = lanes.length;
    const shared = soundIn(null, synth.synthId, synth);
    const found: Note[] = [];
    bars.forEach((bar, at) => {
      const steps = bar.lanes[synth.synthId] ?? [], time = times[at];
      const params = bar.sounds?.[synth.synthId]?.synthParams ?? shared;
      const each = time.duration / Math.max(1, steps.length);
      const when = (step: number) => timeInBar(time, step / steps.length);
      steps.forEach((step, index) => {
        const late = swingLate(index * each, 15 / tempo, swing, project.drumSwingGrid);
        const length = time.ticks ? when(index + 1) - when(index) : each;
        for (const played of expandStepNotes(step, params, length, tempo, random)) {
          const midi = noteNameToMidi(played.note);
          if (midi === null) continue;
          const start = when(index) + late + played.offset;
          found.push({ start, end: start + played.duration, midi, velocity: step.velocity, lane, index: 0, seed: 0 });
        }
      });
    });
    if (found.length === 0) continue;
    const pitches = found.map(note => note.midi);
    lanes.push({ id: synth.synthId, name: laneName(synth.synthId, synth.name), low: pitches.reduce((a, b) => Math.min(a, b)), high: pitches.reduce((a, b) => Math.max(a, b)), count: found.length });
    notes.push(...found);
  }
  notes.sort((a, b) => a.start - b.start || a.lane - b.lane || a.midi - b.midi);
  notes.forEach((note, index) => { note.index = note.seed = index; });

  const hits = drumHits({
    tempo, bars, drumState: heardDrums(project.drumState, project.drumKitMix), drumKitId: project.selectedDrumKitId,
    drumMasterVolume: 1, drumSwing: project.drumSwing, drumSwingGrid: project.drumSwingGrid,
  }, bars.length, whole)
    .map((hit): Hit => ({ time: hit.time, row: hit.instrument, family: familyOf(hit.instrument), strength: Math.max(0, Math.min(1, hit.velocity)) * (0.4 + 0.6 * Math.min(1, hit.settings.volume * 1.4)), index: 0, seed: 0 }))
    .sort((a, b) => a.time - b.time);
  hits.forEach((hit, index) => { hit.index = hit.seed = index; });

  const sections: Section[] = [];
  let bar = 0;
  for (const entry of project.song.entries) {
    const scene = project.scenes.find(item => item.id === entry.sceneId);
    if (!scene) continue;
    const count = sceneBars(scene) * entry.repeats, from = times[bar], to = times[bar + count - 1];
    if (from && to) sections.push({ start: from.start, end: to.start + to.duration, name: scene.name, color: scene.color, sceneId: scene.id, index: sections.length, bars: count });
    bar += count;
  }

  const beats = bars.flatMap((item, at) => beatStarts(item.signature).map(step => timeInBar(times[at], step / barSteps(item.signature))));
  const pitches = notes.map(note => note.midi);
  return {
    title: project.name, tempo, seconds, lanes, notes, hits, sections,
    bars: [...times.map(time => time.start), seconds], beats: [...beats, seconds],
    low: pitches.length ? pitches.reduce((a, b) => Math.min(a, b)) : 48, high: pitches.length ? pitches.reduce((a, b) => Math.max(a, b)) : 72,
  };
}
