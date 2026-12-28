// @ts-check
// Episode match (patches/head/subtitles/episode-match.js): when OpenSubtitles
// files a subtitle under the wrong episode, the right one is taken from the
// episodes next to it and the wrong one is never started by itself.
//
// Tested at the function the player calls (chunk edit in player.chunk.js.json)
// with the player state shape of the real engine. The addon's answers are the
// ones recorded for The Promised Neverland season 1, whose Brazilian files sit
// one episode early.
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

const ADDON = 'https://opensubtitles-v3.strem.io/manifest.json';
const FILE = 'https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/';
const sub = (n, lang, name) => ({ id: 'i' + n, url: FILE + n, lang, subtitleFileName: name, season: 1 });
const BR = (ep) => 'The.Promised.Neverland.S01E' + ep + '.1080p.Blu-Ray.10-Bit.Dual-Audio.LPCM.x265-iAHD.pt-BR.srt';
const DB = {
  9: [sub(41, 'eng', 'HorribleSubs. Yakusoku no Neverland - 09 .1080p.srt'), sub(27, 'pob', BR('10')), sub(26, 'pob', BR('09'))],
  10: [sub(42, 'eng', 'HorribleSubs. Yakusoku no Neverland - 10 .1080p.srt'), sub(28, 'pob', BR('11'))],
  11: [sub(43, 'eng', 'The.Promised.Neverland.S01E11.WEBRip.srt')],
  12: [sub(29, 'pob', BR('12'))],
};

/** Boot with the addon mocked; returns the list of episodes asked. */
async function boot(page, { addons = [ADDON], db = DB, storage = {}, delay = 0 } = {}) {
  /** @type {string[]} */
  const asked = [];
  await page.route((u) => u.hostname === 'opensubtitles-v3.strem.io', async (route) => {
    const ep = (/%3A(\d+)\.json$/.exec(route.request().url()) || [])[1];
    asked.push(ep);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    await route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ subtitles: db[ep] || [] }),
    }).catch(() => {});
  });
  await bootApp(page, {
    core: 'mock',
    localStorage: storage,
    mockCore: { ctx: { profile: { settings: {}, addons: addons.map((transportUrl) => ({ transportUrl })) } } },
  });
  return asked;
}

/** What the player would list, in order: "<file> <origin>[ !]" (! = never started by itself). */
function list(page, { id = 'tt8788458:1:10', filename = null, tracks = null, lang = 'pob', wait = 300 } = {}) {
  const ep = id.split(':')[2];
  const engine = tracks || (DB[ep] || []).map((s) => ({ id: ADDON + '_' + s.id, lang: s.lang, url: s.url, origin: 'OpenSubtitles v3' }));
  return page.evaluate(async ({ id, filename, engine, lang, wait, FILE }) => {
    const w = /** @type {any} */ (window);
    const calls = [];
    const state = { subtitles: engine, selected: { stream: { behaviorHints: { filename } }, subtitlesPath: { resource: 'subtitles', type: 'series', id } } };
    w.__vidaaEpisodeSubs(state, { subtitlesLanguage: lang, secondarySubtitlesLanguage: null }, (l) => calls.push(l));
    const held = calls.length === 0;
    await new Promise((r) => setTimeout(r, wait));
    const last = calls[calls.length - 1] || [];
    return { held, calls: calls.length, tracks: last.map((t) => t.lang + ' ' + t.url.replace(FILE, '') + ' ' + t.origin + (t.otherEpisode ? ' !' : '')) };
  }, { id, filename, engine, lang, wait, FILE });
}

test('episode 10: the right file comes from episode 9, first; the wrong one is marked and last', async ({ page }) => {
  const asked = await boot(page);
  const r = await list(page);
  expect(r.held).toBe(true);
  expect(r.tracks).toEqual(['pob 27 OpenSubtitles v3 · S01E10', 'eng 42 OpenSubtitles v3', 'pob 28 OpenSubtitles v3 · S01E11 !']);
  expect(asked.sort()).toEqual(['10', '11', '9']);
});

test('episode 9: the right file is already there, so only its order changes and no neighbour is asked', async ({ page }) => {
  const asked = await boot(page);
  const r = await list(page, { id: 'tt8788458:1:9' });
  expect(r.tracks).toEqual(['pob 26 OpenSubtitles v3 · S01E09', 'eng 41 OpenSubtitles v3', 'pob 27 OpenSubtitles v3 · S01E10 !']);
  expect(asked).toEqual(['9']);
});

test('episode 11: your language has nothing, the neighbour has the file', async ({ page }) => {
  await boot(page);
  const r = await list(page, { id: 'tt8788458:1:11' });
  expect(r.tracks).toEqual(['pob 28 OpenSubtitles v3 · S01E11', 'eng 43 OpenSubtitles v3']);
});

test('nothing misfiled: the tracks pass through untouched and only this episode is asked', async ({ page }) => {
  const asked = await boot(page);
  const r = await list(page, { id: 'tt8788458:1:12' });
  expect(r.tracks).toEqual(['pob 29 OpenSubtitles v3']);
  expect(asked).toEqual(['12']);
});

test('the number in the video file wins over the catalogue', async ({ page }) => {
  // A release that calls the catalogue's episode 10 "S01E11": its subtitle is right.
  await boot(page);
  const r = await list(page, { filename: 'The.Promised.Neverland.S01E11.1080p.mkv' });
  expect(r.tracks).toEqual(['eng 42 OpenSubtitles v3', 'pob 28 OpenSubtitles v3']);
});

test('films, a missing OpenSubtitles addon and a switched-off setting change nothing', async ({ page }) => {
  const asked = await boot(page, { addons: ['https://other.test/manifest.json'] });
  const plain = ['eng 42 OpenSubtitles v3', 'pob 28 OpenSubtitles v3'];
  expect((await list(page)).tracks).toEqual(plain);
  const film = [{ id: 'f', lang: 'pob', url: FILE + '1', origin: 'OpenSubtitles v3' }];
  const movie = await list(page, { id: 'tt0111161', tracks: film });
  expect(movie).toEqual({ held: false, calls: 1, tracks: ['pob 1 OpenSubtitles v3'] });
  await page.evaluate(() => localStorage.setItem('stremio_episode_subtitle_match', 'false'));
  expect(await list(page)).toEqual({ held: false, calls: 1, tracks: plain });
  expect(asked).toEqual([]);
});

test('a slow answer does not keep the subtitles back for more than a few seconds', async ({ page }) => {
  await boot(page, { delay: 6000 });
  const r = await list(page, { wait: 4600 });
  expect(r).toEqual({ held: true, calls: 1, tracks: ['eng 42 OpenSubtitles v3', 'pob 28 OpenSubtitles v3'] });
});

test('episode numbers are read only when the name gives them with a season', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const read = await page.evaluate((names) => names.map((n) => {
    const p = /** @type {any} */ (window).__vidaaEpisodeMatch.parseName(n);
    return p && [p.season, p.first, p.last];
  }), [
    'Show.S01E09.1080p.srt', '[S1.Ep9] Show.srt', 'show s02 e10.srt', 'Show.1x09.srt', 'Show.S01E09E10.srt', 'Show.S01E09-E10.srt', 'Show.S01E09-10.srt',
    'Show.S01E09-1080p.srt', 'Show.S01E09-10bit.srt',
    '09.srt', '[HorribleSubs] Yakusoku no Neverland - 09 [720p].srt', 'Film.1920x1080.srt', 'Film.DDP5.1x264.srt', '', null,
  ]);
  expect(read).toEqual([
    [1, 9, 9], [1, 9, 9], [2, 10, 10], [1, 9, 9], [1, 9, 10], [1, 9, 10], [1, 9, 10],
    [1, 9, 9], [1, 9, 9],
    null, null, null, null, null, null,
  ]);
});
