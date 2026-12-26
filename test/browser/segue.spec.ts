import { expect, test, type Page } from '@playwright/test';

const open = async (page: Page, hash = '') => {
  const errors: string[] = [], outside: string[] = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (!/^(http:\/\/127\.0\.0\.1:4200|data:|blob:)/.test(request.url())) outside.push(request.url()); });
  await page.goto(`./${hash}`);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  return { errors, outside };
};
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const status = (page: Page) => page.getByRole('status');

test('a set is put together, changed, kept and put in order', async ({ page }, testInfo) => {
  const { errors, outside } = await open(page);
  await expect(page.getByRole('button', { name: 'Make the Mix', exact: true })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}-empty.png`), fullPage: true });
  await press(page, 'Start With Four Songs');
  await expect(page.locator('.song')).toHaveCount(4); await expect(page.locator('.join')).toHaveCount(3);
  await expect(page.locator('.length')).toContainText('4 songs, ');
  await page.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}-four.png`), fullPage: true });
  await press(page, 'Add Seven Corners');
  await expect(page.locator('.song')).toHaveCount(5);
  await press(page, 'Move Seven Corners Up');
  await expect(page.getByRole('button', { name: 'Move Seven Corners Up', exact: true })).toBeFocused();
  await press(page, 'Remove Seven Corners');
  const first = page.locator('.join').first();
  await first.getByRole('button', { name: 'Beat First', exact: true }).click();
  await expect(first.getByRole('button', { name: 'Beat First', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const titles = await page.locator('.song h2').allTextContents();
  await page.reload();
  await expect(page.locator('.song h2')).toHaveText(titles);
  await expect(page.locator('.join').first().getByRole('button', { name: 'Beat First', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'Order by Tempo and Key');
  await expect(page.locator('.song')).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]); expect(outside).toEqual([]);
});

test('two songs become one file: as long as it says, loud enough, never clipped, and with no hole at the join', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const { errors } = await open(page, '#set=demo~velvet-filter.24.48.0.b8!demo~copper-meridian.16.40.0');
  await expect(page.locator('.song')).toHaveCount(2);
  const [, minutes, seconds] = (await page.locator('.length').textContent())!.match(/(\d+):(\d\d)$/)!, told = Number(minutes) * 60 + Number(seconds);
  const began = Date.now();
  await press(page, 'Make the Mix');
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(status(page)).toContainText('Done: ', { timeout: 150_000 });
  console.log(`made ${told} s of mix in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await page.screenshot({ path: testInfo.outputPath(`${testInfo.project.name}-made.png`), fullPage: true });
  const found = await page.evaluate(async () => {
    const data = await (await fetch(document.querySelector('audio')!.src)).arrayBuffer(), sound = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(data), channel = sound.getChannelData(0), rate = sound.sampleRate;
    const levels: number[] = []; let peak = 0;
    for (let at = 0; at + rate <= channel.length; at += rate) { let sum = 0; for (let index = at; index < at + rate; index++) { sum += channel[index] ** 2; peak = Math.max(peak, Math.abs(channel[index])); } levels.push(Math.sqrt(sum / rate)); }
    return { seconds: sound.duration, peak, levels };
  });
  console.log(`levels ${testInfo.project.name}: ${found.levels.map(level => level.toFixed(2)).join(' ')}; peak ${found.peak.toFixed(3)}`);
  expect(found.seconds).toBeGreaterThan(told); expect(found.seconds).toBeLessThan(told + 10);
  expect(found.peak).toBeGreaterThan(0.3); expect(found.peak).toBeLessThanOrEqual(1);
  const music = found.levels.slice(0, told - 1), usual = [...music].sort((a, b) => a - b)[Math.floor(music.length / 2)];
  expect(Math.min(...music)).toBeGreaterThan(usual * 0.2);
  const download = page.waitForEvent('download');
  await press(page, 'Download MP3');
  expect((await download).suggestedFilename()).toBe('Segue mix.mp3');
  // Mirrorball is beside this page on the same site; here a page stands in for it and takes what it is given.
  await page.context().route('**/discobot-mirrorball/**', route => route.fulfill({ contentType: 'text/html', body: '<script>const c = new BroadcastChannel("mirrorball-mix-" + location.hash.slice(5)); c.onmessage = ({ data }) => { if (data.type === "mix") { window.got = { songs: data.score.sections.map(s => s.name), notes: data.score.notes.length, bytes: data.sound.size }; c.postMessage({ type: "taken" }); } }; c.postMessage({ type: "ready" });</script>' }));
  const opening = page.context().waitForEvent('page');
  await press(page, 'Watch in Mirrorball');
  const other = await opening;
  await expect(status(page)).toContainText('Mirrorball has the mix.');
  const got = await other.evaluate(() => (window as any).got);
  expect(got.songs).toEqual(['Velvet Filter', 'Copper Meridian']); expect(got.notes).toBeGreaterThan(100); expect(got.bytes).toBeGreaterThan(1_000_000);
  await other.close();
  // Changed, the set is no longer the one the file is of.
  await page.locator('.join').getByRole('button', { name: 'Cut', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Download MP3', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a join is heard on its own, and a mix can be stopped', async ({ page }) => {
  test.setTimeout(120_000);
  const { errors } = await open(page, '#set=demo~velvet-filter.24.48.0.b4!demo~copper-meridian.16.40.0');
  const hear = page.getByRole('button', { name: 'Hear Velvet Filter into Copper Meridian', exact: true });
  await hear.click();
  await expect(hear).toHaveText('Stop', { timeout: 60_000 });
  await hear.click();
  await expect(hear).toHaveText('Hear It');
  await press(page, 'Make the Mix'); await press(page, 'Stop');
  await expect(status(page)).toHaveText('Stopped.', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Make the Mix', exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a project file goes in, and what is not a song is refused in words', async ({ page }) => {
  await open(page);
  await page.getByLabel('Choose Project Files').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('nonsense') });
  await expect(status(page)).toContainText('That is not a Discobot project file.');
  await page.getByLabel('Choose Project Files').setInputFiles('test/browser/made/song.json');
  await expect(page.locator('.song h2')).toHaveText(['Cathedral']);
  await page.getByLabel('Link to a Discobot song').fill('https://example.com/song');
  await press(page, 'Add');
  await expect(status(page)).toContainText('That is not a link to a song.');
});
