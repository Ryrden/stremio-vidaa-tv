// @ts-check
// Skip Intro (patches/head/player/skip-intro.js): a button over openings,
// recaps and end credits, timed by AniSkip and TheIntroDB.
//
// The databases are mocked with response shapes recorded from the live
// services; the video is a stub whose clock the test moves. What only a TV
// session can confirm: how fast a given stream resumes after the jump.
const { test, expect } = require('@playwright/test');
const { bootApp, installFakeVideoFactory } = require('./helpers');

const MIN = 60000;
const json = (body, status = 200) => ({
  status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body),
});
// Recorded for The Promised Neverland S1E2 (a 1375 s release).
const INTRO_DB = { tvdb_id: 348002, type: 'tv', season: 1, episode: 2, intro: [{ start_ms: 35498, end_ms: 125463 }], credits: [{ start_ms: 1280399, end_ms: null }] };
const ANISKIP = {
  found: true,
  results: [
    { interval: { startTime: 39.671, endTime: 130.021 }, skipType: 'op', episodeLength: 1375.102 },
    { interval: { startTime: 1284.59, endTime: 1375 }, skipType: 'ed', episodeLength: 1375.102 },
  ],
};
const ARM = [
  { myanimelist: 37779, kitsu: 41312, imdb: 'tt8788458', thetvdb: 348002, media: 'TV', 'thetvdb-season': 1 },
  { myanimelist: 39617, kitsu: 42220, imdb: 'tt8788458', thetvdb: 348002, media: 'TV', 'thetvdb-season': 2 },
];

/** Mock the three services; returns the list of URLs asked. */
async function mockServices(page, { introDb = INTRO_DB, aniSkip = ANISKIP, arm = ARM } = {}) {
  /** @type {string[]} */
  const asked = [];
  const serve = (host, body) => page.route((u) => u.hostname === host, (route) => {
    asked.push(route.request().url());
    const answer = typeof body === 'function' ? body(route.request().url()) : body;
    return route.fulfill(answer ? json(answer) : json({ error: 'none' }, 404));
  });
  await serve('api.theintrodb.org', introDb);
  await serve('api.aniskip.com', aniSkip);
  await serve('arm.haglund.dev', arm);
  return asked;
}

const playerUrl = (videoId, metaId = videoId.split(':')[0]) =>
  '/#/player/stream/' + encodeURIComponent('https://addon.test/manifest.json') + '/' +
  encodeURIComponent('https://meta.test/manifest.json') + '/series/' + encodeURIComponent(metaId) + '/' + encodeURIComponent(videoId);

/** Open the player route with a playing stub video of `seconds`. */
async function play(page, { videoId = 'tt8788458:1:2', seconds = 1375.1, storage = {}, player = { nextVideo: { id: 'next' } }, settings = {} } = {}) {
  await installFakeVideoFactory(page);
  await bootApp(page, {
    core: 'mock',
    url: playerUrl(videoId),
    localStorage: storage,
    mockCore: { player, ctx: { profile: { settings: Object.assign({ interfaceLanguage: 'en-US', bingeWatching: true, nextVideoNotificationDuration: 35000 }, settings) } } },
  });
  await page.evaluate((duration) => {
    const w = /** @type {any} */ (window);
    w.__seeks = [];
    w.__ended = 0;
    w.__vidaaPlayerSeek = (ms) => { w.__seeks.push(ms); w.__v.currentTime = ms / 1000; };
    w.__vidaaPlayerEnded = () => { w.__ended++; };
    w.__v = w.__makeFakeVideo({ duration });
    w.__v.play();
    // Playback: the clock stands where the test puts it and keeps ticking.
    w.__at = (s) => { w.__v.currentTime = s; w.__v.dispatchEvent(new Event('timeupdate')); };
    w.__ticking = true;
    setInterval(() => { if (w.__ticking) w.__v.dispatchEvent(new Event('timeupdate')); }, 100);
  }, seconds);
}
const at = (page, s) => page.evaluate((t) => /** @type {any} */ (window).__at(t), s);
const key = (page, code) => page.evaluate((k) => {
  const e = new KeyboardEvent('keydown', { keyCode: k, which: k, bubbles: true, cancelable: true });
  let reachedApp = false;
  const spy = () => { reachedApp = true; };
  document.addEventListener('keydown', spy);
  document.body.dispatchEvent(e);
  document.removeEventListener('keydown', spy);
  return reachedApp;
}, code);
const OK = 13, LEFT = 37;
const seeks = (page) => page.evaluate(() => /** @type {any} */ (window).__seeks);
const loaded = (page) => page.waitForFunction(() => /** @type {any} */ (window).__vidaaSkipIntro.segments().length > 0, null, { timeout: 8000 });
const btn = (page) => page.locator('#vidaa-skip-button');

test('reads the episode from the route; films and unknown ids are left alone', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const r = await page.evaluate((hash) => {
    const S = /** @type {any} */ (window).__vidaaSkipIntro;
    return {
      route: S.videoIdFromHash(hash),
      noVideo: S.videoIdFromHash('#/player/stream'),
      imdb: S.parseVideoId('tt8788458:1:2'),
      kitsu: S.parseVideoId('kitsu:41312:2'),
      tmdb: S.parseVideoId('tmdb:83097:1:2'),
      film: S.parseVideoId('tt0111161'),
      other: S.parseVideoId('yt_id:abc'),
    };
  }, playerUrl('tt8788458:1:2').slice(1));
  expect(r).toEqual({
    route: 'tt8788458:1:2', noVideo: null,
    imdb: { source: 'imdb', id: 'tt8788458', season: 1, episode: 2 },
    kitsu: { source: 'kitsu', id: '41312', season: null, episode: 2 },
    tmdb: { source: 'tmdb', id: '83097', season: 1, episode: 2 },
    film: null, other: null,
  });
});

test('drops broken entries and keeps open-ended credits', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const r = await page.evaluate((MIN) => {
    const S = /** @type {any} */ (window).__vidaaSkipIntro;
    return {
      // Recorded for One Piece S1E5: an empty recap, and "credits" at the start.
      onePiece: S.fromTheIntroDb({ intro: [{ start_ms: null, end_ms: 110373 }], recap: [{ start_ms: 0, end_ms: 0 }], credits: [{ start_ms: 0, end_ms: 154738 }] }, 24 * MIN),
      open: S.fromTheIntroDb({ intro: [], credits: [{ start_ms: 1280399, end_ms: null }] }, 1375102),
      noSegment: S.fromTheIntroDb({ intro: [{ start_ms: null, end_ms: null }] }, 24 * MIN),
      tooLong: S.fromTheIntroDb({ intro: [{ start_ms: 0, end_ms: 9 * MIN }] }, 24 * MIN),
      nothing: S.fromTheIntroDb(null, 0),
    };
  }, MIN);
  expect(r).toEqual({
    onePiece: [{ type: 'intro', from: 0, to: 110373 }],
    open: [{ type: 'credits', from: 1280399, to: null }],
    noSegment: [], tooLong: [], nothing: [],
  });
});

test('the release with the same length wins, then TheIntroDB, then a similar length', async ({ page }) => {
  await mockServices(page);
  await bootApp(page, { core: 'none' });
  const intro = (seconds) => page.evaluate(async (s) => {
    const S = /** @type {any} */ (window).__vidaaSkipIntro;
    return (await S.lookup(S.parseVideoId('tt8788458:1:2'), s * 1000)).filter((x) => x.type === 'intro')[0];
  }, seconds);
  expect(await intro(1375.4)).toEqual({ type: 'intro', from: 39671, to: 130021 }); // AniSkip, same release
  expect(await intro(1370.5)).toEqual({ type: 'intro', from: 35498, to: 125463 }); // another release

  await page.unrouteAll();
  await mockServices(page, { introDb: null });
  expect(await intro(1370.5)).toEqual({ type: 'intro', from: 39671, to: 130021 }); // only a similar one
  expect(await intro(1500)).toBeUndefined();                                       // a different cut
});

test('anime ids go through AniSkip; a season split in parts is not guessed', async ({ page }) => {
  const asked = await mockServices(page, { introDb: null, arm: (url) => (url.includes('/ids?') ? ARM[0] : ARM) });
  await bootApp(page, { core: 'none' });
  const r = await page.evaluate(async (arm) => {
    const S = /** @type {any} */ (window).__vidaaSkipIntro;
    const part2 = Object.assign({}, arm[0], { myanimelist: 1 });
    return {
      kitsu: (await S.lookup(S.parseVideoId('kitsu:41312:2'), 1375100)).length,
      season2: S.seasonEntry(arm, 2).myanimelist,
      split: S.seasonEntry(arm.concat([part2]), 1),
      notAnime: S.seasonEntry([], 1),
    };
  }, ARM);
  expect(r).toEqual({ kitsu: 2, season2: 39617, split: null, notAnime: null });
  expect(asked.some((u) => u.includes('api.aniskip.com/v2/skip-times/37779/2?'))).toBe(true);
});

test('the button shows over the opening; OK jumps to its end and never reaches the app', async ({ page }) => {
  await mockServices(page);
  await play(page);
  await at(page, 10);
  await loaded(page);
  await expect(btn(page)).toBeHidden();
  await at(page, 41);
  await expect(btn(page)).toBeVisible();
  await expect(btn(page)).toContainText('Skip Intro');
  expect(await key(page, OK)).toBe(false);
  expect(await seeks(page)).toEqual([130021]);
  await expect(btn(page)).toBeHidden();
  expect(await key(page, OK)).toBe(true); // OK is the player's again
});

test('another key hands OK back to the player controls', async ({ page }) => {
  await mockServices(page);
  await play(page);
  await at(page, 41);
  await expect(btn(page)).toHaveAttribute('data-armed', 'true', { timeout: 8000 });
  await key(page, LEFT);
  await expect(btn(page)).toHaveAttribute('data-armed', 'false');
  expect(await key(page, OK)).toBe(true);
  expect(await seeks(page)).toEqual([]);
});

test('the button leaves after 15 s and while paused', async ({ page }) => {
  await page.clock.install();
  await mockServices(page);
  await play(page);
  await page.clock.runFor(500);
  await at(page, 10);
  await loaded(page);
  await at(page, 41);
  await page.clock.runFor(300);
  await expect(btn(page)).toBeVisible();
  // A paused video sends no timeupdate, which would offer the button again.
  await page.evaluate(() => { const w = /** @type {any} */ (window); w.__ticking = false; w.__v.dispatchEvent(new Event('pause')); });
  await expect(btn(page)).toBeHidden();
  await page.evaluate(() => { /** @type {any} */ (window).__ticking = true; });
  await page.clock.runFor(300); // playing on offers it again
  await expect(btn(page)).toBeVisible();
  await page.clock.runFor(16000);
  await expect(btn(page)).toBeHidden();
});

test('credits up to the end offer the next episode; a scene after them is jumped to', async ({ page }) => {
  await mockServices(page);
  await play(page);
  await at(page, 1290);
  await expect(btn(page)).toContainText('Next Episode', { timeout: 8000 });
  await key(page, OK);
  expect(await page.evaluate(() => /** @type {any} */ (window).__ended)).toBe(1);
  expect(await seeks(page)).toEqual([]);

  // Attack on Titan S3E14: 1420 s credits, then a preview to 1435 s.
  await page.unrouteAll();
  await mockServices(page, { aniSkip: null, introDb: { intro: [], credits: [{ start_ms: 1329984, end_ms: 1420054 }] } });
  // In one step: the length is read as soon as the episode changes.
  await page.evaluate((h) => {
    Object.defineProperty(/** @type {any} */ (window).__v, 'duration', { configurable: true, get: () => 1435 });
    location.hash = h;
  }, playerUrl('tt2560140:3:14').slice(1));
  await at(page, 1335);
  await expect(btn(page)).toContainText('Skip Credits', { timeout: 8000 });
  await key(page, OK);
  expect(await seeks(page)).toEqual([1420054]);
});

test('no Next Episode button without a next episode, or once the app shows its own popup', async ({ page }) => {
  await mockServices(page);
  await play(page, { player: { nextVideo: null } });
  await at(page, 1290);
  await loaded(page);
  await page.waitForTimeout(400);
  await expect(btn(page)).toBeHidden();
  await page.evaluate(() => /** @type {any} */ (window).__setMockCore('player', { nextVideo: { id: 'next' } }));
  await at(page, 600);
  await at(page, 1345); // 30 s left: the app's popup is up
  await page.waitForTimeout(400);
  await expect(btn(page)).toBeHidden();
});

test('Automatic skips an opening once; rewinding into it plays it', async ({ page }) => {
  await mockServices(page);
  await play(page, { storage: { stremio_skip_intro: 'auto' }, settings: { interfaceLanguage: 'pt-BR' } });
  await at(page, 41);
  await expect(page.locator('#vidaa-skip-toast')).toHaveText('Abertura pulada', { timeout: 8000 });
  expect(await seeks(page)).toEqual([130021]);
  await at(page, 131);
  await at(page, 60);
  await expect(btn(page)).toContainText('Pular abertura');
  expect(await seeks(page)).toEqual([130021]);
});

test('Off asks nobody; so does an episode Stremio times itself', async ({ page }) => {
  const asked = await mockServices(page);
  await play(page, { storage: { stremio_skip_intro: 'off' } });
  await at(page, 41);
  await page.waitForTimeout(600);
  expect(asked).toEqual([]);
  await expect(btn(page)).toBeHidden();
  // Supporter accounts get times from the engine: its own button is used.
  await page.evaluate(() => {
    localStorage.setItem('stremio_skip_intro', 'button');
    /** @type {any} */ (window).__setMockCore('player', { introOutro: { intro: { from: 1, to: 2 }, outro: null } });
  });
  await at(page, 41);
  await loaded(page);
  await page.waitForTimeout(400);
  await expect(btn(page)).toBeHidden();
});

test('Settings has a Skip Intro row', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const item = await page.evaluate(() => {
    const it = (/** @type {any} */ (window).__vidaaSettingsItems || []).filter((i) => i.id === 'skip-intro-mode')[0];
    const before = it.getLabel();
    it.options[1].onSelect();
    return { type: it.type, before, after: it.getLabel(), options: it.options.map((o) => o.label), stored: localStorage.getItem('stremio_skip_intro') };
  });
  expect(item).toEqual({ type: 'choice', before: 'Skip Intro: Show Button', after: 'Skip Intro: Automatic', options: ['Show Button', 'Automatic', 'Off'], stored: 'auto' });
});
