// @ts-check
// External ASS/SSA subtitles (patches/head/subtitles/ass-files.js + chunk
// edits): a file the streaming server cannot convert and whose own site refuses
// requests from other pages is read through the server's /proxy and shown.
//
// The first test replays a failure photographed on a TV: SubSense offered a
// .ssa from dl.opensubtitles.org and the player answered "Failed to load
// external subtitles".
const { test, expect } = require('@playwright/test');
const { bootApp, startSubtitleEngine: startEngine } = require('./helpers');

const SERVER = 'http://192.168.0.8:11470';
const FILE = 'https://dl.opensubtitles.org/en/download/src-api/vrf-1/file/2.ssa';
const CORS = { 'Access-Control-Allow-Origin': '*' };
const SSA = [
  '[Script Info]', 'ScriptType: v4.00+', '',
  '[V4+ Styles]', 'Format: Name, Fontname, Fontsize', 'Style: Default,Arial,20', '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Comment: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,not shown',
  'Dialogue: 0,0:00:05.00,0:00:08.50,Default,Ana,0,0,0,,{\\i1}Second, with a comma{\\i0}\\Nand <two> lines',
  'Dialogue: 0,0:00:01.25,0:00:04.00,Default,,0,0,0,,{\\an8\\pos(1,2)}Olá, coração',
  'Dialogue: 1,0:00:01.25,0:00:04.00,Default,,0,0,0,,{\\bord4}Olá, coração',
  'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0{\\p0}',
].join('\r\n');

/** @param {import('@playwright/test').Page} page */
async function pick(page, track) {
  await page.evaluate((t) => {
    const v = window.__sub.video;
    v.dispatch({ type: 'command', commandName: 'addExtraSubtitlesTracks', commandArgs: { tracks: [t] } });
    v.dispatch({ type: 'setProp', propName: 'selectedExtraSubtitlesTrackId', propValue: t.id });
  }, track);
}
const track = { id: 'ssa', lang: 'pt-BR', label: 'pt-BR (SubSense)', origin: 'SubSense', url: SERVER + '/subtitles.vtt?from=' + encodeURIComponent(FILE), fallbackUrl: FILE };
const textAt = (page, ms) => page.evaluate((t) => { window.__sub.setTime(t); return window.__sub.container.textContent; }, ms);

test('engine: an .ssa that only the server can reach is read through its proxy', async ({ page }) => {
  /** @type {string[]} */
  const asked = [];
  await page.route((u) => u.hostname === '192.168.0.8' || u.hostname === 'dl.opensubtitles.org', (route) => {
    const u = route.request().url();
    asked.push(u.replace(SERVER, ''));
    if (u.includes('/subtitles.vtt')) return route.fulfill({ status: 200, contentType: 'text/vtt', headers: CORS, body: 'WEBVTT\n\n' });
    if (u.includes('/proxy/')) return route.fulfill({ status: 200, contentType: 'text/plain', headers: CORS, body: Buffer.from(SSA, 'utf8') });
    return route.abort();
  });
  await bootApp(page, { core: 'none', localStorage: { stremio_server_url: SERVER } });
  await startEngine(page);
  await pick(page, track);
  await expect.poll(() => page.evaluate(() => window.__sub.events)).toEqual(['loaded']);
  expect(await textAt(page, 2000)).toBe('Olá, coração');
  expect(await textAt(page, 6000)).toContain('Second, with a comma');
  expect(await textAt(page, 6000)).toContain('and <two> lines');
  expect(await textAt(page, 9000)).toBe('');
  expect(asked.filter((u) => u.startsWith('/proxy/'))).toEqual(['/proxy/d=https%3A%2F%2Fdl.opensubtitles.org/en/download/src-api/vrf-1/file/2.ssa']);
});

test('engine: a file nobody can reach is still reported as an error', async ({ page }) => {
  await page.route((u) => u.hostname === '192.168.0.8' || u.hostname === 'dl.opensubtitles.org', (route) => route.abort());
  await bootApp(page, { core: 'none', localStorage: { stremio_server_url: SERVER } });
  await startEngine(page);
  await pick(page, track);
  await expect.poll(() => page.evaluate(() => window.__sub.events.length)).toBe(1);
  expect(await page.evaluate(() => window.__sub.events)).not.toEqual(['loaded']);
});

test('converter: dialogue only, in order, once; other formats untouched', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const r = await page.evaluate((ssa) => {
    const w = /** @type {any} */ (window);
    return { vtt: w.__vidaaAssToVtt(ssa), srt: w.__vidaaAssToVtt('1\n00:00:01,000 --> 00:00:02,000\nHi') };
  }, SSA);
  expect(r.vtt).toBe('WEBVTT\n\n00:00:01.250 --> 00:00:04.000\nOlá, coração\n\n00:00:05.000 --> 00:00:08.500\nSecond, with a comma\nand &lt;two&gt; lines\n');
  expect(r.srt).toBe('1\n00:00:01,000 --> 00:00:02,000\nHi');
});
