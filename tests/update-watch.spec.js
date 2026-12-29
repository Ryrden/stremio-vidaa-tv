// @ts-check
// Update watch (patches/head/platform/sw-register.js): an app left open looks
// for a new version when it comes back to the screen, at most every 5 minutes
// and never while something plays. The browser's own check only runs when the
// page loads.
const { test, expect } = require('@playwright/test');
const { bootApp, bootHome } = require('./helpers');

/** A registration that counts update() calls, and a clock that can be moved. */
function fakeRegistration() {
  const w = /** @type {any} */ (window);
  w.__updates = 0;
  w.__skip = 0;
  const real = Date.now;
  Date.now = () => real() + w.__skip;
  w.__reg = { installing: null, waiting: null, addEventListener() {}, update() { w.__updates++; return w.__offline ? Promise.reject(new Error('offline')) : Promise.resolve(); } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: () => Promise.resolve(w.__reg), controller: null, addEventListener() {}, ready: new Promise(() => {}) } });
}

test('coming back to the screen looks for a new version, but not in the player or twice in a row', async ({ page }) => {
  await page.addInitScript(fakeRegistration);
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

test('going to another page looks for a new version', async ({ page }) => {
  await bootHome(page, { init: [[fakeRegistration]] });
  await page.evaluate(() => { /** @type {any} */ (window).__skip += 6 * 60 * 1000; });
  expect(await page.evaluate(() => /** @type {any} */ (window).__updates)).toBe(0);
  // With the remote: the side menu, down to Discover, OK.
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowDown', 'ArrowDown', 'Enter']) {
    await page.keyboard.press(key, { delay: 80 });
    await page.waitForTimeout(500);
  }
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('discover');
  expect(await page.evaluate(() => /** @type {any} */ (window).__updates)).toBe(1);
});

test('Check for Updates looks right away and says what it found', async ({ page }) => {
  await page.addInitScript(fakeRegistration);
  await bootApp(page, { core: 'none' });
  const press = () => page.evaluate(() => /** @type {any} */ (window).__vidaaSettingsItems.find((i) => i.id === 'check-updates').onClick());
  await press();
  await expect(page.locator('body')).toContainText('This is the latest version');
  await page.evaluate(() => { /** @type {any} */ (window).__reg.installing = {}; });
  await press();
  await expect(page.locator('body')).toContainText('New version found');
  await page.evaluate(() => { const w = /** @type {any} */ (window); w.__reg.installing = null; w.__offline = true; });
  await press();
  await expect(page.locator('body')).toContainText('Could not look for a new version');
  expect(await page.evaluate(() => /** @type {any} */ (window).__updates)).toBe(3);
});
