import type { ProjectState } from '@app/services/localService';
import type { SampleRecord } from '@app/services/sampleStore';
import { songsApi } from '@app/services/account';
import { decodeShare } from '@app/services/shareLink';
import { MAX_PROJECT_FILE_BYTES, readEmbeddedSamples } from '@app/services/projectSamples';
import { DEMO_SONGS, demoSong, readSong } from './open';

// A song and how it got here. `link` is what goes in this page's address to open the same song again;
// a file or a project of this browser has none, because nothing is uploaded.
export interface Opened { project: ProjectState; samples: SampleRecord[]; by?: string; link?: string }

export async function openDemo(id: string): Promise<Opened> { return { project: demoSong(id), samples: [], link: `demo=${id}` }; }
export async function openFile(file: File): Promise<Opened> {
  if (file.size > MAX_PROJECT_FILE_BYTES) throw new Error('That file is larger than any Discobot project.');
  let content: unknown;
  try { content = JSON.parse(await file.text()); } catch { throw new Error('That is not a Discobot project file. In Discobot, choose Project, then Save Project File.'); }
  return { project: readSong(content), samples: (await readEmbeddedSamples(content)).samples };
}
async function openCode(code: string): Promise<Opened> {
  const page = await songsApi.get(code);
  return { project: readSong(page.project), samples: [], by: page.author, link: `s=${code}` };
}
async function openPayload(payload: string): Promise<Opened> {
  let content: unknown;
  try { content = await decodeShare(payload); } catch { throw new Error('This link was cut short on its way here. Copy the whole of it and paste it again.'); }
  return { project: readSong(content), samples: [], link: `song=${payload}` };
}

// What a link or this page's own address says to open, or null when it names no song.
export function wanted(text: string): { kind: 's' | 'song' | 'demo'; value: string } | null {
  const hash = text.trim().replace(/^[^#]*#/, '');
  for (const part of hash.split('&')) {
    const [kind, value = ''] = part.split('=', 2);
    if (kind === 's' && /^[a-z0-9]{10}$/i.test(value)) return { kind, value: value.toLowerCase() };
    if (kind === 'song' && /^[A-Za-z0-9_-]{20,}$/.test(value)) return { kind, value };
    if (kind === 'demo' && DEMO_SONGS.some(song => song.id === value)) return { kind, value };
  }
  return /^[a-z0-9]{10}$/i.test(text.trim()) ? { kind: 's', value: text.trim().toLowerCase() } : null;
}
export async function openLink(text: string): Promise<Opened> {
  const want = wanted(text);
  if (!want) throw new Error('That is not a link to a song. In Discobot, open the Project menu, choose Share Link and copy the link it gives.');
  return want.kind === 's' ? openCode(want.value) : want.kind === 'song' ? openPayload(want.value) : openDemo(want.value);
}

// The projects Discobot has in this browser. This page is served beside Discobot, so it can read them;
// it opens the store only when it is already there and never writes to it.
export interface Kept { id: string; name: string; updatedAt: number }
async function library(): Promise<IDBDatabase | null> {
  try {
    if (!(await indexedDB.databases()).some(item => item.name === 'discobot-projects')) return null;
    return await new Promise(resolve => {
      const request = indexedDB.open('discobot-projects');
      request.onupgradeneeded = () => { request.transaction?.abort(); };
      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
      request.onerror = request.onblocked = () => resolve(null);
    });
  } catch { return null; }
}
async function reading<T>(ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const database = await library();
  if (!database) return null;
  try {
    return await new Promise((resolve, reject) => { const request = ask(database.transaction('projects', 'readonly').objectStore('projects')); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  } catch { return null; } finally { database.close(); }
}
export async function keptProjects(): Promise<Kept[]> {
  const all = await reading<any[]>(store => store.getAll()) ?? [];
  return all.filter(item => typeof item?.id === 'string' && typeof item.name === 'string' && item.project?.song?.entries?.length)
    .map(item => ({ id: item.id, name: item.name, updatedAt: Number(item.updatedAt) || 0 })).sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function openKept(id: string): Promise<Opened> {
  const found = await reading<any>(store => store.get(id));
  if (!found) throw new Error('That project is no longer in this browser.');
  return { project: readSong({ format: 'discobot-project', formatVersion: 1, project: found.project }), samples: [] };
}
