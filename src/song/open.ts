import { localService, type ProjectState } from '@app/services/localService';
import { DEFAULT_DRUM_FX, DEFAULT_EFFECTS_LOOP, DEFAULT_PARAMS, createDefaultDrumState } from '@app/studio/studioState';
import { SAMPLE_SONGS } from '@app/services/sampleSongs';
import { buildSampleSong } from '@app/services/sampleSong';
import { createBuiltInPresets } from '@app/services/builtInPresets';

// Every way a song gets in ends here. Whatever it came from is untrusted, and goes through the
// checks Discobot itself puts a project file through.
export function readSong(file: unknown): ProjectState {
  localService.setDefaults({ synthParams: DEFAULT_PARAMS, drumState: createDefaultDrumState(), effectsLoop: DEFAULT_EFFECTS_LOOP, drumFx: DEFAULT_DRUM_FX });
  const read = localService.readProjectFile(file);
  if (!read.ok) throw new Error(read.error);
  if (!read.project.song.entries.length) throw new Error('This project has no song order yet. In Discobot, add its scenes to the song, then open it here again.');
  return read.project;
}

export const DEMO_SONGS = SAMPLE_SONGS.map(song => ({ id: song.id, name: song.name, genre: song.genre }));

const blankFile = () => {
  const steps = Array.from({ length: 16 }, () => ({ active: false, velocity: 0.7 }));
  const pattern = { id: 'blank', name: 'Blank', steps, bars: 1 };
  const blank = { format: 'discobot-project', formatVersion: 1, project: { version: 1, revision: 0, savedPatterns: [], name: 'Blank', tempo: 120, drumState: createDefaultDrumState(), effectsLoop: DEFAULT_EFFECTS_LOOP, drumFx: DEFAULT_DRUM_FX, synths: [{ synthId: 1, pattern, patterns: [pattern], synthParams: DEFAULT_PARAMS, synthModelId: 'generic', synthModelParams: {} }], scenes: [], song: { entries: [], loop: false } } };
  return blank;
};

export function demoSong(id: string): ProjectState {
  const song = SAMPLE_SONGS.find(entry => entry.id === id);
  const file = song && buildSampleSong(blankFile(), createBuiltInPresets(), song);
  if (!file) throw new Error('That song could not be made.');
  return readSong(file);
}
