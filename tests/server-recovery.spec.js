// @ts-check
// Server recovery (patches/head/kernel/server-url.js): the engine checks the
// streaming server once. When that check fails because the TV's Wi-Fi or the
// PC was not awake yet, the app has to find out by itself that the server is
// back, also when the viewer has already opened a video.
//
// Real engine, simulated server.
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

const SERVER = 'http://192.168.0.8:11470';
const SETTINGS = {
  options: [], baseUrl: SERVER,
  values: {
    appPath: '/x', cacheRoot: '/x', serverVersion: '4.20.12', remoteHttps: '', localAddonEnabled: false,
    transcodeHorsepower: 0.75, transcodeMaxBitRate: 0, transcodeConcurrency: 1, transcodeTrackConcurrency: 1,
    transcodeHardwareAccel: true, transcodeProfile: null, allTranscodeProfiles: [], transcodeMaxWidth: 1920,
    proxyStreamsEnabled: false, cacheSize: 2147483648, btMaxConnections: 55, btHandshakeTimeout: 20000,
    btRequestTimeout: 4000, btDownloadSpeedSoftLimit: 2621440, btDownloadSpeedHardLimit: 3670016, btMinPeersForStable: 5,
  },
};

/** Boot against a server that refuses connections until `server.up`. */
async function boot(page, up) {
  const server = { up, hits: 0 };
  await page.context().route((u) => u.host === '192.168.0.8:11470', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/settings') server.hits++;
    if (!server.up) return route.abort();
    const body = path === '/settings' ? SETTINGS : path === '/casting' ? [] :
      path === '/network-info' ? { availableInterfaces: [] } : path === '/device-info' ? { availableHardwareAccelerations: [] } : {};
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  });
  await bootApp(page, { core: 'real', localStorage: { stremio_server_url: SERVER } });
  await page.waitForFunction(() => /** @type {any} */ (window).__VIDAA_CORE_READY__ === true, null, { timeout: 30000 });
  return server;
}
const openVideo = (page) => page.evaluate(() => history.replaceState(null, '', '#/player/x'));
const online = (page) => page.evaluate(() => /** @type {any} */ (window).core.getState('streaming_server').then((s) => !!(s && s.baseUrl)));

test('a server that comes back while a video is open is found again', async ({ page }) => {
  test.setTimeout(60000);
  const server = await boot(page, false);
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__SERVER_HEALTH__.status), { timeout: 10000 }).toBe('offline');
  await openVideo(page);
  expect(await online(page)).toBe(false);
  server.up = true;
  await expect.poll(() => online(page), { timeout: 20000 }).toBe(true);
});

test('a server that is fine is left alone while a video is open', async ({ page }) => {
  test.setTimeout(60000);
  const server = await boot(page, true);
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).__SERVER_HEALTH__.status), { timeout: 10000 }).toBe('online');
  await expect.poll(() => online(page)).toBe(true);
  await openVideo(page);
  await page.waitForTimeout(500);
  const before = server.hits;
  await page.waitForTimeout(12000);
  expect(server.hits).toBe(before);
});
