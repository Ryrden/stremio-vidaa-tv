// @ts-check
// Auto-Play Best Stream (patches/head/player/autoplay-best.js) and streams
// that only open a web page.
//
// Ratings addons (AIORatings, Ratings, …) add a card to the stream list whose
// only address is an externalUrl. They answer at once, torrent addons do not,
// and Auto-Play read the list 2 s after the page opened: the card was the only
// "stream", so it was played ("Stream is not supported"). It showed most on
// "next episode", where the app opens that page by itself.
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

const RATINGS = {
  addon: { manifest: { id: 'ratings' } },
  content: { type: 'Ready', content: [{ name: 'AIORatings', description: 'IMDb 8 · RT 90', externalUrl: 'https://ratings.test/', deepLinks: { player: '#/player/ratings-card' } }] },
};
const TORRENTS = {
  addon: { manifest: { id: 'torrents' } },
  content: { type: 'Ready', content: [{ name: 'Torrents 480p', infoHash: 'abc', deepLinks: { player: '#/player/torrent' } }] },
};
const LOADING = { addon: { manifest: { id: 'torrents' } }, content: { type: 'Loading' } };

const open = async (page, streams) => {
  await bootApp(page, { core: 'mock', url: '/#/', localStorage: { stremio_autoplay_best: 'true' }, mockCore: { meta_details: { streams } } });
  await page.evaluate(() => { window.location.hash = '#/detail/series/tt1/tt1%3A1%3A2'; });
};
const hash = (page) => page.evaluate(() => window.location.hash);

test('waits for the torrent addon instead of playing the ratings card', async ({ page }) => {
  await open(page, [RATINGS, LOADING]);
  await page.waitForTimeout(4500); // the first read is at 2 s
  expect(await hash(page)).toBe('#/detail/series/tt1/tt1%3A1%3A2');
  await page.evaluate((streams) => /** @type {any} */ (window).__setMockCore('meta_details', { streams }), [RATINGS, TORRENTS]);
  await page.waitForFunction(() => window.location.hash === '#/player/torrent', null, { timeout: 5000 });
});

test('a list with nothing but web pages is left to the user', async ({ page }) => {
  await open(page, [RATINGS]);
  await page.waitForTimeout(5000);
  expect(await hash(page)).toBe('#/detail/series/tt1/tt1%3A1%3A2');
});

test('leaving the page cancels the pick', async ({ page }) => {
  await open(page, [RATINGS, LOADING]);
  await page.waitForTimeout(2500);
  await page.evaluate(() => { window.location.hash = '#/settings'; });
  await page.evaluate((streams) => /** @type {any} */ (window).__setMockCore('meta_details', { streams }), [RATINGS, TORRENTS]);
  await page.waitForTimeout(2500);
  expect(await hash(page)).toBe('#/settings');
});

test('the shared reader tells web pages and unanswered addons apart', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const r = await page.evaluate(([ratings, torrents, loading]) => {
    const S = /** @type {any} */ (window).__vidaaStreams;
    return {
      external: [S.isExternal(ratings.content.content[0]), S.isExternal(torrents.content.content[0]), S.isExternal({ url: 'http://x/a.mp4', externalUrl: 'http://x' })],
      loading: [S.isLoading({ streams: [ratings, loading] }), S.isLoading({ streams: [ratings, torrents] }), S.isLoading(null)],
    };
  }, [RATINGS, TORRENTS, LOADING]);
  expect(r).toEqual({ external: [true, false, false], loading: [true, false, false] });
});
