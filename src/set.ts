import { openDemo, openKept, openLink, type Opened } from './song/sources';
import { trackOf, type Track } from './mix/track';
import { JOIN_LENGTHS, fits, type Entry, type Join, type JoinStyle, type MixSet } from './mix/plan';

// A set as a line of text: which songs, which of their bars, and how each goes into the next. It is what this
// page keeps, and what a link to a set holds. The songs themselves are fetched again from where they were.
// A song that came as a file has nowhere to be fetched from, so it is kept for this visit only.
const STYLES: Record<JoinStyle, string> = { blend: 'b', under: 'u', drop: 'd', cut: 'c' };
export const sourceOf = (track: Track): string | null => track.opened.link ?? null;

export function writeSet(set: MixSet): string {
  const kept = set.entries.map((entry, index) => ({ entry, join: set.joins[index], source: sourceOf(entry.track) })).filter(item => item.source);
  return kept.map(({ entry, join, source }, index) => [source!.replace('=', '~'), entry.from, entry.to, entry.shift, ...(join && index < kept.length - 1 ? [STYLES[join.style] + join.bars] : [])].join('.')).join('!');
}
export interface Wanted { source: string; from: number; to: number; shift: number; join: Join | null }
export function readSet(text: string): Wanted[] {
  if (text.length > 400000) return [];
  return text.split('!').slice(0, 24).flatMap(part => {
    const [source = '', from, to, shift, join = ''] = part.split('.'), [kind, value = ''] = source.split('~');
    if (!['demo', 's', 'song', 'kept'].includes(kind) || !/^[\w-]+$/.test(value) || ![from, to, shift].every(value => /^-?\d{1,5}$/.test(value ?? ''))) return [];
    const style = (Object.keys(STYLES) as JoinStyle[]).find(name => STYLES[name] === join[0]), bars = Number(join.slice(1));
    return [{ source: `${kind}=${value}`, from: Number(from), to: Number(to), shift: Math.max(-2, Math.min(2, Number(shift))), join: style ? { style, bars: JOIN_LENGTHS.includes(bars) ? bars : 8 } : null }];
  });
}
const open = (source: string): Promise<Opened> => (source.startsWith('demo=') ? openDemo(source.slice(5)) : source.startsWith('kept=') ? openKept(source.slice(5)).then(opened => ({ ...opened, link: source })) : openLink(`#${source}`));
export async function openWanted(list: Wanted[]): Promise<{ entries: Entry[]; joins: Array<Join | null>; lost: number }> {
  const found = await Promise.all(list.map(async want => {
    try {
      const track = trackOf(await open(want.source)), last = track.bars.length, from = Math.max(0, Math.min(last - 1, want.from)), to = Math.max(from + 1, Math.min(last, want.to));
      return fits(track, from, to) ? { entry: { track, from, to, shift: track.fixed ? 0 : want.shift }, join: want.join } : null;
    } catch { return null; }
  }));
  const here = found.filter(item => item !== null);
  return { entries: here.map(item => item.entry), joins: here.slice(0, -1).map(item => item.join), lost: list.length - here.length };
}
