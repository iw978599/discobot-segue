import type { ProjectState } from '@app/services/localService';
import type { Scene, DrumRow, DrumSample, SynthParameters, SynthSample } from '@discobot/engine';
import { renderArrangement, EXPORT_RATE, type ExportArrangement } from '@app/services/wavExport';
import { loadBuiltInWave, loadCymbals, parseWaveBundle } from '@app/services/builtInWaves';
import { heardDrums } from '@app/services/kitMix';
import { drumRowsOf } from '@app/services/drumKits';
import { sampleKey, soundIn } from '@app/services/sceneSounds';
import { toDrumSample } from '@app/services/drumSamples';
import { renderTrackTakes } from '@app/services/trackRender';
import { barTicks, timeInBar, type BarTime } from '@app/services/patternLength';
import { INSTRUMENT_TYPE, getSample, type SampleRecord } from '@app/services/sampleStore';
import type { Recording } from '@app/services/clipRecordings';

// The song's sound, made by Discobot's own export. A song's imported samples come from the file that was
// opened, or from Discobot's store when it is on this device; nothing is ever written to that store.
// Discobot's renderer pauses the browser's offline render to say how far it is, and not every browser can
// (Firefox cannot). There a pause that never comes is asked for instead: no progress, and the same sound.
if (typeof OfflineAudioContext !== 'undefined' && !OfflineAudioContext.prototype.suspend) OfflineAudioContext.prototype.suspend = () => new Promise<void>(() => undefined);

export interface Missing { samples: number; guests: string[] }

const decode = async (data: ArrayBuffer): Promise<Recording> => {
  const buffer = await new OfflineAudioContext(1, 1, EXPORT_RATE).decodeAudioData(data.slice(0));
  return { rate: buffer.sampleRate, channels: Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, channel) => buffer.getChannelData(channel)) };
};

// Everything a song needs to be played, read once: what it is made of, and its recordings.
export interface Ready { arrangement: ExportArrangement; missing: Missing; tracks: NonNullable<ProjectState['audioTracks']>; recordings: Map<string, Recording> }
export async function readySound(project: ProjectState, carried: SampleRecord[]): Promise<Ready> {
  let samples = 0;
  const found = new Map<string, Promise<SampleRecord | undefined>>(), read = new Map<string, Promise<Recording | null>>();
  const stored = (id: string) => {
    if (!found.has(id)) found.set(id, Promise.resolve(carried.find(sample => sample.id === id) ?? getSample(id).catch(() => undefined)).then(sample => { if (!sample) samples++; return sample; }));
    return found.get(id)!;
  };
  const recording = (id: string) => {
    if (!read.has(id)) read.set(id, stored(id).then(sample => (sample ? decode(sample.data) : null)).catch(() => null));
    return read.get(id)!;
  };
  const single = async (id: string): Promise<DrumSample | null> => { const taken = await recording(id); return taken && toDrumSample(taken.channels, taken.rate); };
  const instrument = async (params: SynthParameters): Promise<SynthSample | null> => {
    if (params.engine !== 'sample' || !params.sample) return null;
    if (params.sample.wave) return loadBuiltInWave(params.sample.wave);
    if (!params.sample.id) return null;
    const sample = await stored(params.sample.id);
    if (sample?.type === INSTRUMENT_TYPE) return [...parseWaveBundle(sample.data).values()][0] ?? null;
    return single(params.sample.id);
  };

  const drumSamples: Partial<Record<DrumRow, DrumSample>> = {}, synthSamples: Record<number, SynthSample> = {}, soundSamples: Record<string, SynthSample> = {};
  for (const row of drumRowsOf(project.drumState)) {
    const id = project.drumState[row]?.sampleId, sample = id && await single(id);
    if (sample) drumSamples[row] = sample;
  }
  for (const synth of project.synths) {
    const sample = await instrument(soundIn(null, synth.synthId, synth));
    if (sample) synthSamples[synth.synthId] = sample;
    for (const scene of project.scenes) {
      const params = scene.sounds?.[synth.synthId]?.synthParams, key = params && sampleKey(params);
      if (!params || !key || key in soundSamples) continue;
      const own = await instrument(params);
      if (own) soundSamples[key] = own;
    }
  }
  const arrangement: ExportArrangement = {
    tempo: project.tempo, drumState: heardDrums(project.drumState, project.drumKitMix), drumKitId: project.selectedDrumKitId, drumMasterVolume: project.drumMasterVolume,
    drumSwing: project.drumSwing, drumSwingGrid: project.drumSwingGrid, drumFx: project.drumFx, effectsLoop: project.effectsLoop,
    synths: project.synths.map(synth => ({ id: synth.synthId, pattern: synth.pattern, synthParams: soundIn(null, synth.synthId, synth), muted: false, solo: false, swing: synth.swing })),
    ...(project.songAutomation ? { songAutomation: project.songAutomation } : {}),
    drumCymbals: await loadCymbals(project.selectedDrumKitId), drumSamples, synthSamples, soundSamples,
  };
  const tracks = project.audioTracks ?? [], recordings = new Map<string, Recording>();
  for (const id of new Set(tracks.flatMap(track => track.clips.map(clip => clip.sampleId)))) { const taken = await recording(id); if (taken) recordings.set(id, taken); }
  return { arrangement, missing: { samples, guests: (project.guests ?? []).map(guest => guest.name) }, tracks, recordings };
}

// Some bars of a song, as a mix has laid them out. `before` is how many ticks of the song were left out ahead of
// them: what is placed along the song (recordings, automation) moves back by as much.
export async function renderBars(ready: Ready, bars: Scene[], times: BarTime[], before: number, onProgress: (fraction: number) => void): Promise<[Float32Array, Float32Array]> {
  let arrangement: ExportArrangement = { ...ready.arrangement, bars };
  if (before && arrangement.songAutomation) arrangement = { ...arrangement, songAutomation: arrangement.songAutomation.map(line => ({ ...line, points: line.points.map(point => ({ ...point, tick: point.tick - before })) })) };
  const starts: number[] = [];
  let ticks = 0;
  for (const bar of bars) { starts.push(ticks); ticks += barTicks(bar.signature); }
  const tracks = ready.tracks.map(track => ({ ...track, clips: track.clips.filter(clip => clip.at >= before && clip.at < before + ticks) }));
  if (tracks.some(track => track.clips.length)) {
    const secondsOf = (tick: number) => { const at = tick - before, bar = Math.max(0, starts.filter(start => start <= at).length - 1); return timeInBar(times[bar], (at - starts[bar]) / barTicks(bars[bar].signature)); };
    const end = Math.max(...tracks.flatMap(track => track.clips.map(clip => secondsOf(clip.at) + clip.length)));
    const trackTakes = renderTrackTakes(tracks, ready.recordings, secondsOf, Math.ceil(end * EXPORT_RATE), EXPORT_RATE, bars.map(bar => bar.mutes?.kit?.solo === true));
    if (trackTakes.length) arrangement = { ...arrangement, trackTakes };
  }
  const { channels } = await renderArrangement(arrangement, { onProgress });
  return [channels[0], channels[1]];
}
