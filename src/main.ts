import '@fontsource-variable/bricolage-grotesque/wdth.css';
import './style.css';
import { clock, download, h } from './dom';
import { DEMO_SONGS } from './song/open';
import { keptProjects, openDemo, openFile, openKept, openLink, type Opened } from './song/sources';
import { keyName, moved } from './mix/key';
import { JOIN_LENGTHS, JOIN_STYLES, fits, gentleOrder, joinFor, newEntry, planOf, type Entry, type Join, type JoinStyle, type MixSet, type Plan } from './mix/plan';
import { trackOf } from './mix/track';
import { Stopped, joinSound, missingFrom, mixMp3 } from './mix/mixdown';
import { openWanted, readSet, sourceOf, writeSet } from './set';
import { drawMix, inkOf } from './roll';
import { watch } from './watch';

const KEEP = 'discobot_segue_v1', MOST = 24;
let entries: Entry[] = [], joins: Array<Join | null> = [], plan: Plan = planOf({ entries: [], joins: [] });
// The set as asked for: a join nobody has chosen is worked out again whenever its songs change.
const setNow = (): MixSet => ({ entries, joins: entries.slice(1).map((next, index) => joins[index] ?? joinFor(entries[index], next)) });
let work: AbortController | null = null, mix: { url: string; blob: Blob; plan: Plan } | null = null;
let context: AudioContext | null = null, heard: { source: AudioBufferSourceNode; index: number } | null = null, making: number | null = null;

const status = h('p', { class: 'status', role: 'status' }), say = (text: string) => { status.textContent = text; };
const failed = (cause: unknown, otherwise: string) => { if (!(cause instanceof Stopped)) say(cause instanceof Error ? cause.message : otherwise); };

// The print of the mix, with a line through it while it plays.
const canvas = h('canvas', { role: 'img', 'aria-label': 'The mix, every song in its own colour' }), line = h('div', { class: 'line', hidden: true }), names = h('div', { class: 'names', 'aria-hidden': 'true' });
const player = h('audio', { controls: true, 'aria-label': 'The finished mix' });
const roll = h('div', { class: 'roll' }, canvas, line, names);
roll.addEventListener('click', event => { if (mix && plan.seconds) { player.currentTime = (event.clientX - roll.getBoundingClientRect().left) / roll.clientWidth * plan.seconds; void player.play(); } });
const make = h('button', { class: 'make', onClick: () => { if (work) work.abort(); else void makeMix(); } }, 'Make the Mix');
const bar = h('progress', { max: 1, 'aria-label': 'Making the mix', hidden: true }), length = h('p', { class: 'length' });
const list = h('ol', { class: 'set' }), finished = h('section', { class: 'finished', 'aria-label': 'The finished mix', hidden: true });
const order = h('button', { onClick: () => { const next = gentleOrder(entries.map(entry => entry.track)).map(index => entries[index].track); entries = []; for (const track of next) entries.push(newEntry(track, entries[entries.length - 1])); joins = []; changed(); say('In order of tempo, then key, with the joins chosen again.'); } }, 'Order by Tempo and Key');
const share = h('button', { onClick: () => {
  const left = entries.filter(entry => !sourceOf(entry.track) || sourceOf(entry.track)!.startsWith('kept=')).length;
  const link = `${location.origin}${location.pathname}#set=${writeSet({ ...setNow(), entries: entries.map(entry => (sourceOf(entry.track)?.startsWith('kept=') ? { ...entry, track: { ...entry.track, opened: { ...entry.track.opened, link: undefined } } } : entry)) })}`;
  navigator.clipboard.writeText(link).then(() => say(left ? `Link copied. ${left === 1 ? 'One song is' : `${left} songs are`} only in this browser, so the link leaves ${left === 1 ? 'it' : 'them'} out. Publish from Discobot to include ${left === 1 ? 'it' : 'them'}.` : 'Link copied. It opens this set, with your joins, for anyone.'), () => say('The link could not be copied in this browser.'));
} }, 'Copy Link to This Set');

function paint() {
  plan = planOf(setNow());
  drawMix(canvas, setNow(), plan);
  names.replaceChildren(...plan.pieces.map((piece, index) => { const name = h('span', {}, entries[index].track.title); name.style.left = `${piece.start / plan.seconds * 100}%`; name.style.maxWidth = `${((plan.pieces[index + 1]?.start ?? plan.seconds) - piece.start) / plan.seconds * 100}%`; return name; }));
  length.textContent = entries.length ? `${entries.length} ${entries.length === 1 ? 'song' : 'songs'}, ${clock(plan.seconds)}` : '';
  make.disabled = !entries.length; order.disabled = entries.length < 3; share.disabled = !entries.length;
  roll.hidden = !entries.length;
}
function changed(keepMix = false) {
  if (!keepMix && mix) { URL.revokeObjectURL(mix.url); mix = null; player.removeAttribute('src'); finished.hidden = true; line.hidden = true; }
  // A mix half made is of a set that no longer is.
  work?.abort(); hush(); paint(); rows();
  try { localStorage.setItem(KEEP, writeSet(setNow())); } catch { /* a private window keeps nothing */ }
}
const change = (index: number, patch: Partial<Entry>) => { entries = entries.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)); changed(); };

function select<T extends string | number>(label: string, value: T, options: Array<[T, string]>, onPick: (value: T) => void) {
  const box = h('select', { 'aria-label': label, onChange: () => { const found = options.find(([id]) => String(id) === box.value); if (found) onPick(found[0]); } }, ...options.map(([id, name]) => h('option', { value: String(id) }, name)));
  box.value = String(value); box.dataset.key = label;
  return box;
}
function songRow(entry: Entry, index: number) {
  const { track } = entry, last = track.sections.length - 1;
  const at = (seconds: number) => clock(seconds);
  const blocks = h('div', { class: 'blocks', 'aria-hidden': 'true' }, ...track.sections.map(section => { const block = h('span', { class: section.bar + section.bars <= entry.from || section.bar >= entry.to ? 'out' : '' }, section.name); block.style.flexGrow = String(section.bars); return block; }));
  const starts = track.sections.map((section, place): [number, string] => [section.bar, `${place + 1}. ${section.name}`]), ends = track.sections.map((section, place): [number, string] => [section.bar + section.bars, `${place + 1}. ${section.name}`]);
  const extra = (options: Array<[number, string]>, value: number): Array<[number, string]> => (options.some(([bar]) => bar === value) ? options : [...options, [value, `Bar ${options === starts ? value + 1 : value}`]]);
  const move = (by: number) => { const next = [...entries]; [next[index], next[index + by]] = [next[index + by], next[index]]; entries = next; joins = []; changed(); focusOn(by < 0 ? `Move ${track.title} Up` : `Move ${track.title} Down`); };
  const row = h('li', { class: 'song' },
    h('div', { class: 'title' }, h('h2', {}, track.title), h('p', {}, [track.by ? `by ${track.by}` : '', `${Math.round(track.project.tempo)} BPM`, track.key ? keyName(moved(track.key, entry.shift)) : '', `at ${at(plan.pieces[index].start)}`].filter(Boolean).join(', '))),
    h('div', { class: 'move' },
      h('button', { 'aria-label': `Move ${track.title} Up`, disabled: index === 0, onClick: () => move(-1) }, 'Up'), h('button', { 'aria-label': `Move ${track.title} Down`, disabled: index === entries.length - 1, onClick: () => move(1) }, 'Down'),
      h('button', { 'aria-label': `Remove ${track.title}`, onClick: () => { entries = entries.filter((_, place) => place !== index); joins = joins.filter((_, place) => place !== index).slice(0, Math.max(0, entries.length - 1)); changed(); say(`${track.title} is out of the set.`); } }, 'Remove')),
    blocks,
    h('div', { class: 'trim' },
      h('label', {}, 'Start at', select(`Start ${track.title} at`, entry.from, extra(starts, entry.from), from => { const to = entry.to > from && fits(track, from, entry.to) ? entry.to : track.sections.map(section => section.bar + section.bars).filter(bar => bar > from && fits(track, from, bar)).pop() ?? from + 1; change(index, { from, to }); })),
      last > 0 && h('label', {}, 'End after', select(`End ${track.title} after`, entry.to, extra(ends, entry.to), to => { const from = entry.from < to && fits(track, entry.from, to) ? entry.from : track.sections.map(section => section.bar).filter(bar => bar < to && fits(track, bar, to))[0] ?? to - 1; change(index, { from, to }); })),
      track.key && !track.fixed && h('label', {}, 'Key', select(`Key of ${track.title}`, entry.shift, [-2, -1, 0, 1, 2].map((shift): [number, string] => [shift, `${keyName(moved(track.key!, shift))}${shift ? ` (${shift > 0 ? 'up' : 'down'} ${Math.abs(shift)})` : ' (as written)'}`]), shift => change(index, { shift })))),
    h('p', { class: 'lost', hidden: true }));
  row.style.setProperty('--ink', inkOf(index));
  if (track.opened.project.guests?.length || JSON.stringify(track.project.drumState).includes('sampleId') || track.project.synths.some(synth => synth.synthParams.sample?.id)) void missingFrom(track).then(missing => {
    const words = [missing.guests.length ? `${missing.guests.join(' and ')} will not be heard: a guest instrument plays only inside Discobot.` : '', missing.samples ? `${missing.samples === 1 ? 'One recording is' : `${missing.samples} recordings are`} not here. Save the project file from Discobot and add that instead.` : ''].filter(Boolean).join(' ');
    const note = row.querySelector<HTMLElement>('.lost')!; note.textContent = words; note.hidden = !words;
  }, () => undefined);
  return row;
}
function joinRow(index: number) {
  const asked = setNow().joins[index], join = plan.joins[index], a = entries[index].track.title, b = entries[index + 1].track.title;
  const pick = (next: Join) => { const all = setNow().joins as Array<Join | null>; joins = entries.slice(1).map((_, at) => (at === index ? next : joins[at] ?? null)); void all; changed(); };
  const styles = h('div', { class: 'styles', role: 'group', 'aria-label': `How ${a} goes into ${b}` }, ...JOIN_STYLES.map(style => h('button', { 'aria-pressed': String(asked.style === style.id), 'data-key': `${style.id} ${index}`, title: style.says, onClick: () => { pick({ ...asked, style: style.id as JoinStyle }); focusOn(`${style.id} ${index}`); } }, style.name)));
  const words = [join.note ?? JOIN_STYLES.find(style => style.id === join.style)!.says, Math.round(join.tempoFrom) !== Math.round(join.tempoTo) ? `${Math.round(join.tempoFrom)} to ${Math.round(join.tempoTo)} BPM.` : '', join.apart !== null && join.style !== 'cut' && join.style !== 'drop' ? (join.apart <= 1 ? 'The keys fit.' : 'The keys clash.') : ''].filter(Boolean).join(' ');
  const hear = h('button', { class: 'hear', 'aria-label': `Hear ${a} into ${b}`, onClick: () => { void hearJoin(index); } }, 'Hear It');
  const row = h('li', { class: 'join' }, styles, asked.style !== 'cut' && select(`Bars from ${a} into ${b}`, asked.bars, JOIN_LENGTHS.map((bars): [number, string] => [bars, `${bars} bars`]), bars => pick({ ...asked, bars })), hear, h('p', {}, words));
  row.style.setProperty('--ink', inkOf(index)); row.style.setProperty('--next', inkOf(index + 1));
  row.dataset.join = String(index);
  return row;
}
const focusOn = (key: string) => { const found = [...list.querySelectorAll<HTMLButtonElement>('button, select')].find(item => item.getAttribute('aria-label') === key || item.dataset.key === key); (found?.disabled ? found.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)') : found)?.focus({ preventScroll: true }); };
function rows() {
  const held = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') ?? document.activeElement.dataset.key : null;
  list.replaceChildren(...entries.flatMap((entry, index) => [songRow(entry, index), ...(index < entries.length - 1 ? [joinRow(index)] : [])]));
  empty.hidden = entries.length > 0;
  if (held) focusOn(held);
}

function hush() { preview?.abort(); preview = null; heard?.source.stop(); heard = null; making = null; for (const button of list.querySelectorAll('.hear')) button.textContent = 'Hear It'; }
let turn = 0, preview: AbortController | null = null;
async function hearJoin(index: number) {
  const again = heard?.index === index || making === index, mine = ++turn;
  hush();
  if (again) return;
  player.pause();
  context ??= new AudioContext();
  void context.resume();
  const button = list.querySelector<HTMLButtonElement>(`[data-join='${index}'] .hear`)!;
  const control = preview = new AbortController();
  making = index; button.textContent = 'Getting Ready';
  try {
    const buffer = await joinSound(setNow(), index, () => undefined, control.signal);
    if (mine !== turn) return;
    const source = context.createBufferSource(); source.buffer = buffer; source.connect(context.destination); source.start();
    making = null; heard = { source, index }; button.textContent = 'Stop';
    source.onended = () => { if (heard?.source === source) hush(); };
  } catch (cause) { if (mine === turn) { hush(); failed(cause, 'That join could not be made.'); } }
}

async function makeMix() {
  const control = new AbortController(), set = setNow(), made = plan;
  turn++; hush(); player.pause();
  work = control; make.textContent = 'Stop'; bar.hidden = false; bar.value = 0;
  try {
    const blob = await mixMp3(set, made, (fraction, index) => { bar.value = fraction; say(`Playing in ${set.entries[index].track.title}`); }, control.signal);
    if (control.signal.aborted) return;
    if (mix) URL.revokeObjectURL(mix.url);
    mix = { url: URL.createObjectURL(blob), blob, plan: made };
    player.src = mix.url; line.hidden = false;
    const tracks = made.pieces.map((piece, index) => `${clock(piece.start)} ${set.entries[index].track.title}${set.entries[index].track.by ? ` by ${set.entries[index].track.by}` : ''}`);
    finished.replaceChildren(player, h('div', { class: 'after' },
      h('button', { class: 'go', onClick: () => download(blob, 'Segue mix.mp3') }, 'Download MP3'),
      h('button', { onClick: () => { navigator.clipboard.writeText(tracks.join('\n')).then(() => say('Track list copied.'), () => say('The track list could not be copied in this browser.')); } }, 'Copy Track List'),
      h('button', { onClick: () => { watch(set, made, blob, say); } }, 'Watch in Mirrorball')));
    finished.hidden = false;
    say(`Done: ${clock(made.seconds)}, ${Math.round(blob.size / 1048576)} MB. Press anywhere on the picture to play from there.`);
  } catch (cause) { failed(cause, 'The mix could not be made.'); }
  finally { if (control.signal.aborted) say('Stopped.'); if (work === control) work = null; make.textContent = 'Make the Mix'; bar.hidden = true; }
}
const follow = () => { requestAnimationFrame(follow); if (mix) line.style.transform = `translateX(${player.currentTime / mix.plan.seconds * roll.clientWidth}px)`; };

// Getting songs in.
async function add(...waiting: Array<Promise<Opened>>) {
  say('Opening');
  const before = entries.length;
  for (const wait of waiting) {
    if (entries.length >= MOST) { say(`A set holds ${MOST} songs.`); return; }
    try { const track = trackOf(await wait); entries = [...entries, newEntry(track, entries[entries.length - 1])]; } catch (cause) { failed(cause, 'That song could not be opened.'); changed(); return; }
  }
  changed();
  if (entries.length > before) say(entries.length - before === 1 ? `${entries[entries.length - 1].track.title} is in the set.` : `${entries.length - before} songs are in the set.`);
}
const link = h('input', { type: 'text', id: 'link', placeholder: 'https://', autocomplete: 'off', spellcheck: false });
const files = h('input', { type: 'file', id: 'files', accept: '.json,application/json', multiple: true, onChange: () => { void add(...[...files.files ?? []].map(openFile)); files.value = ''; } });
const mine = h('div', { class: 'mine', hidden: true });
const adding = h('section', { class: 'adding', 'aria-labelledby': 'adding' }, h('h2', { id: 'adding' }, 'Add songs'),
  h('form', { onSubmit: (event: Event) => { event.preventDefault(); if (!link.value.trim()) return; const text = link.value; void add(openLink(text)).then(() => { link.value = ''; }); } }, h('label', { for: 'link' }, 'Link to a Discobot song'), h('div', { class: 'pair' }, link, h('button', {}, 'Add'))),
  h('div', { class: 'files' }, files, h('label', { for: 'files' }, 'Choose Project Files')),
  mine,
  h('div', {}, h('h3', {}, "Discobot's sample songs"), h('div', { class: 'samples' }, ...DEMO_SONGS.map(song => h('button', { 'aria-label': `Add ${song.name}`, onClick: () => { void add(openDemo(song.id)); } }, h('b', {}, song.name), h('span', {}, song.genre))))));
const empty = h('div', { class: 'empty' }, h('p', {}, 'Your set is empty. Add songs, or begin with four that go well together.'), h('button', { class: 'go', onClick: () => { void add(...['silver-satellite', 'copper-meridian', 'velvet-filter', 'paper-clicks'].map(openDemo)); } }, 'Start With Four Songs'));

document.getElementById('app')!.append(
  h('header', {}, h('h1', {}, 'Segue'), h('p', {}, 'One unbroken mix out of ', h('a', { href: 'https://iw978599.github.io/discobot/' }, 'Discobot'), ' songs. They are played again from their notes, so tempos and keys meet exactly.')),
  h('section', { class: 'print', 'aria-label': 'The mix' }, roll, h('div', { class: 'press' }, make, length, bar, status), finished),
  h('main', {}, h('section', { 'aria-label': 'The set' }, empty, list, h('div', { class: 'tools' }, order, share)), adding),
  h('footer', {}, h('p', {}, 'Mixes are made in this browser and nothing is uploaded. The MP3 encoder is LAME, through ', h('a', { href: 'https://www.npmjs.com/package/@breezystack/lamejs' }, 'lamejs'), ' (LGPL 3.0). ', h('a', { href: 'https://github.com/iw978599/discobot-segue' }, 'Source'), '.')));
new ResizeObserver(() => drawMix(canvas, setNow(), plan)).observe(roll);
void keptProjects().then(found => { if (!found.length) return; mine.append(h('h3', {}, 'Your projects in this browser'), h('div', { class: 'samples' }, ...found.slice(0, 40).map(project => h('button', { 'aria-label': `Add ${project.name}`, onClick: () => { void add(openKept(project.id).then(opened => ({ ...opened, link: `kept=${project.id}` }))); } }, h('b', {}, project.name))))); mine.hidden = false; });

async function begin() {
  const asked = location.hash.startsWith('#set=') ? location.hash.slice(5) : '';
  let text = asked;
  try { text ||= localStorage.getItem(KEEP) ?? ''; } catch { /* nothing kept */ }
  changed();
  if (text) { const opened = await openWanted(readSet(text)); entries = opened.entries; joins = opened.joins; changed(); if (opened.lost) say(`${opened.lost === 1 ? 'One song' : `${opened.lost} songs`} of this set could not be opened again.`); }
  // From here on the set is this browser's own, and a reload must not bring the link's back.
  if (asked) history.replaceState(null, '', location.pathname);
  document.documentElement.dataset.ready = 'true';
}
addEventListener('hashchange', () => { if (location.hash.startsWith('#set=')) void begin(); });
void begin(); follow();
