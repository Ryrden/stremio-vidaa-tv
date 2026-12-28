// @ts-check
// Update watch (patches/head/platform/sw-register.js): an app left open looks
// for a new version when it comes back to the screen, at most every 5 minutes
// and never while something plays. The browser's own check only runs when the
// page loads.
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

test('coming back to the screen looks for a new version, but not in the player or twice in a row', async ({ page }) => {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.__updates = 0;
    const real = Date.now;
    w.__skip = 0;
    Date.now = () => real() + w.__skip;
    const reg = { addEventListener() {}, update() { w.__updates++; return Promise.resolve(); } };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: () => Promise.resolve(reg), controller: null, addEventListener() {}, ready: new Promise(() => {}) } });
  });
  await bootApp(page, { core: 'none' });
  const counts = await page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const back = () => { document.dispatchEvent(new Event('visibilitychange')); return w.__updates; };
    const out = [back()];                 // just loaded: the browser has checked
    w.__skip += 6 * 60 * 1000; out.push(back());
    out.push(back());                     // again right away
    w.__skip += 6 * 60 * 1000;
    history.replaceState(null, '', '#/player/x'); out.push(back());
    history.replaceState(null, '', '#/home'); out.push(back());
    return out;
  });
  expect(counts).toEqual([0, 1, 1, 1, 2]);
});
