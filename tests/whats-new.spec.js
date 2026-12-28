// @ts-check
// What's New (patches/head/platform/whats-new.js + release-notes.js): the
// release notes open once after an update, never on a first visit, and wait
// while something else has the screen.
const { test, expect } = require('@playwright/test');
const { bootApp } = require('./helpers');

const SEEN = 'vidaa_whats_new_seen';
const HOME = '/#/home';
const NOTES = [
  { id: '2026-03-02', title: 'March 2', changes: [{ text: 'Third', by: ['ann', 'bob'], reported: ['cid'], ref: 7 }] },
  { id: '2026-03-01.2', title: 'March 1, again', changes: [{ text: 'Second', by: ['ann'] }] },
  { id: '2026-03-01', title: 'March 1', changes: [{ text: 'First <b>&</b>', by: ['bob'] }] },
];
const modal = (page) => page.locator('#vidaa-whats-new');
const seen = (page) => page.evaluate((k) => localStorage.getItem(k), SEEN);

/** Boot with known notes. `updated`: a service worker already controls the page. */
function boot(page, { url = HOME, updated = true, storage = {} } = {}) {
  return bootApp(page, {
    core: 'mock',
    url,
    init: [
      [(notes) => {
        // The page's own notes give way to these.
        Object.defineProperty(window, '__VIDAA_RELEASE_NOTES__', { configurable: true, get: () => notes, set() {} });
      }, NOTES],
      [(storage) => {
        // Once: a reload keeps what the app stored.
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        for (const k of Object.keys(storage)) localStorage.setItem(k, storage[k]);
      }, storage],
      [(updated) => {
        const sw = { controller: updated ? {} : null, register: () => new Promise(() => {}), addEventListener() {}, ready: new Promise(() => {}) };
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
      }, updated],
    ],
  });
}

test('after an update the new entry opens once, with who made and reported it', async ({ page }) => {
  await boot(page);
  await expect(modal(page)).toBeVisible({ timeout: 10000 });
  await expect(modal(page)).toContainText('Third');
  await expect(modal(page)).toContainText('By ann and bob · reported by cid · #7');
  await expect(modal(page)).not.toContainText('Second'); // came from a version without notes
  expect(await seen(page)).toBe('2026-03-02');

  await page.keyboard.press('Enter'); // OK is focused
  await expect(modal(page)).toHaveCount(0);
  await page.reload();
  await page.waitForTimeout(6000);
  await expect(modal(page)).toHaveCount(0);
});

test('a TV that skipped versions gets everything it missed; text is shown as text', async ({ page }) => {
  await boot(page, { storage: { [SEEN]: '2026-02-01' } });
  await expect(modal(page)).toBeVisible({ timeout: 10000 });
  for (const text of ['Third', 'Second', 'First <b>&</b>']) await expect(modal(page)).toContainText(text);
});

test('only the entries after the last one seen are shown', async ({ page }) => {
  await boot(page, { storage: { [SEEN]: '2026-03-01' } });
  await expect(modal(page)).toBeVisible({ timeout: 10000 });
  await expect(modal(page)).toContainText('Second');
  await expect(modal(page)).not.toContainText('First');
});

test('a first visit shows nothing and starts from the newest entry', async ({ page }) => {
  await boot(page, { updated: false });
  await page.waitForTimeout(6000);
  await expect(modal(page)).toHaveCount(0);
  expect(await seen(page)).toBe('2026-03-02');
});

test('waits for the sign-in, a video, the App Lock and other dialogs', async ({ page }) => {
  await boot(page, { url: '/#/login' });
  const go = (hash) => page.evaluate((h) => history.replaceState(null, '', h), hash);
  const stillWaiting = async () => {
    await page.waitForTimeout(2500); // > 2 ticks
    await expect(modal(page)).toHaveCount(0);
  };
  await page.waitForTimeout(3000); // the start delay
  await stillWaiting();
  await go('#/player/x');
  await stillWaiting();
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__vidaaUI.modal({ id: 'other', title: 'Other' });
    w.__lockOpen = w.__vidaaAppLock.isOpen;
    history.replaceState(null, '', '#/home');
  });
  await stillWaiting();
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__vidaaAppLock.isOpen = () => true;
    w.__vidaaUI.closeModal('other');
  });
  await stillWaiting();
  expect(await seen(page)).toBe(null);
  await page.evaluate(() => { const w = /** @type {any} */ (window); w.__vidaaAppLock.isOpen = w.__lockOpen; });
  await expect(modal(page)).toBeVisible({ timeout: 5000 });
});

test('the Settings row lists every entry; Back closes it without reaching the app', async ({ page }) => {
  await boot(page, { storage: { [SEEN]: '2026-03-02' } });
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__vidaaSettingsItems.find((i) => i.id === 'whats-new').onClick();
    w.__reached = 0;
    document.addEventListener('keydown', () => { w.__reached++; });
  });
  for (const text of ['Third', 'Second', 'First']) await expect(modal(page)).toContainText(text);
  await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 461, bubbles: true, cancelable: true })));
  await expect(modal(page)).toHaveCount(0);
  expect(await page.evaluate(() => /** @type {any} */ (window).__reached)).toBe(0);
});

test('the shipped notes are complete: newest first, and every change names its author', async ({ page }) => {
  await bootApp(page, { core: 'none' });
  const notes = await page.evaluate(() => /** @type {any} */ (window).__VIDAA_RELEASE_NOTES__);
  const ids = notes.map((n) => n.id);
  expect(ids).toEqual([...new Set(ids)].sort().reverse());
  for (const n of notes) {
    expect(n.id).toMatch(/^\d{4}-\d\d-\d\d(\.\d)?$/);
    expect(n.title).toBeTruthy();
    expect(n.changes.length).toBeGreaterThan(0);
    for (const c of n.changes) {
      expect(c.text).toBeTruthy();
      expect(c.by.length).toBeGreaterThan(0);
      for (const name of [...c.by, ...(c.reported || [])]) expect(name).toMatch(/^[A-Za-z0-9](-?[A-Za-z0-9]){0,38}$/);
    }
  }
});
