// Writes the project file the browser tests open. Playwright does not know Discobot's module names, so
// it is made here, by the same code the page uses.
import { mkdirSync, writeFileSync } from 'node:fs';
import { demoSong } from '../src/song/open';
mkdirSync('test/browser/made', { recursive: true });
writeFileSync('test/browser/made/song.json', JSON.stringify({ format: 'discobot-project', formatVersion: 1, project: demoSong('cathedral') }));
