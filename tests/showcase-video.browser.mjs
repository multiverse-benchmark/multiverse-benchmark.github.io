// The video button of the title block: where it is, that the video is fetched only when
// it is pressed, and that the player shows the whole picture and stops when it is closed.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4173/');
const output = process.env.QA_OUTPUT_DIR || 'artifacts/tests';
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = modulePath ? await import(modulePath) : await import('playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined, headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const results = [];
const check = name => { results.push({ name, passed: true }); console.log(`PASS ${name}`); };
await mkdir(output, { recursive: true });

for (const viewport of [{ width: 1440, height: 900 }, { width: 420, height: 800 }]) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const videoRequests = [];
  page.on('request', request => { if (request.url().endsWith('.mp4')) videoRequests.push(request.url()); });
  const size = `${viewport.width}x${viewport.height}`;

  await page.goto(base.href);
  const button = page.locator('[data-showcase-video-open]');
  await button.waitFor();
  assert.equal((await button.innerText()).trim(), 'Watch 1-min showcase');
  // In the first group of the title block, after the links to the paper, the codebase and the dataset.
  assert.deepEqual(
    await page.locator('.paper-links-group').first().locator('.paper-button').allInnerTexts().then(texts => texts.map(text => text.replace(/coming soon/, '').trim())),
    ['Paper', 'Codebase', 'Dataset', 'Watch 1-min showcase'],
  );
  assert.equal(videoRequests.length, 0, 'the video is not fetched before the button is pressed');
  check(`${size}: the button is in the title block and nothing is fetched yet`);

  await button.click();
  const dialog = page.locator('dialog.showcase-video');
  const video = dialog.locator('video');
  await page.waitForFunction(() => {
    const player = document.querySelector('dialog.showcase-video video');
    return player && player.videoWidth > 0 && player.currentTime > 0.3;
  });
  assert.equal(await dialog.evaluate(element => element.open), true);
  assert.equal(await video.evaluate(player => player.paused), false);
  assert.deepEqual(await video.evaluate(player => [player.videoWidth, player.videoHeight]), [1920, 1508]);
  assert.ok(Math.abs(await video.evaluate(player => player.duration) - 72.5) < 1, 'the video is about 1 minute 12 seconds long');
  assert.ok(videoRequests.length > 0 && videoRequests.every(url => url.endsWith('media/multiverse-showcase.mp4')));
  // The whole player is inside the window, and the picture leaves a strip under it for the
  // controls, so that they do not cover the caption at the lower edge of the video.
  const box = await video.boundingBox();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, 'the player fits in the window');
  const pictureHeight = box.width * 1508 / 1920;
  assert.ok(box.height - pictureHeight >= 60, 'a strip for the controls is under the picture');
  assert.equal(await video.evaluate(player => getComputedStyle(player).objectPosition), '50% 0%');
  check(`${size}: the button plays the video, with its picture clear of the controls`);
  await page.screenshot({ path: path.join(output, `showcase-video-${size}.png`) });

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog.showcase-video').open);
  assert.equal(await video.evaluate(player => player.paused), true);
  check(`${size}: closing the player stops the video`);

  await button.click();
  await page.waitForFunction(() => {
    const player = document.querySelector('dialog.showcase-video video');
    return !player.paused && player.currentTime > 0.2;
  });
  assert.ok(await video.evaluate(player => player.currentTime) < 5, 'the video starts again from the beginning');
  await dialog.locator('.showcase-video-close').click();
  await page.waitForFunction(() => !document.querySelector('dialog.showcase-video').open);
  check(`${size}: the button plays it from the start again, and the close button closes it`);

  assert.deepEqual(errors, []);
  await page.close();
}

await browser.close();
await writeFile(path.join(output, 'showcase-video.json'), JSON.stringify({ base: base.href, results }, null, 2));
console.log(`${results.length} checks passed`);
