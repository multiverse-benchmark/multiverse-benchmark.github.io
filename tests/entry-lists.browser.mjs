// The views that list the entries of the validation set leaderboard hold every entry, each in a
// frame of its own that scrolls: the ranked table and the list of runs of a task scroll down,
// under their headings; the bar chart and the columns of the result explorer scroll sideways. No
// entry is left out, and a link to an entry brings it into view inside its frame. The boards of
// the test set and of v1.0.0 do not grow, and show every model at once.
//
// The suite reads what it expects from the served site itself, so it holds for the site as
// built and for a preview built with many more entries (scripts/tests/make_trial_entries.py):
//
//   BASE_URL=http://127.0.0.1:4173/ node tests/entry-lists.browser.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { servedRunIndex } from './lib/site.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4173/');
const output = process.env.QA_OUTPUT_DIR || 'artifacts/tests';
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = modulePath ? await import(modulePath) : await import('playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined, headless: true, args: ['--no-sandbox'] });
await mkdir(output, { recursive: true });
const check = name => console.log(`PASS ${name}`);
const runs = await servedRunIndex(base);
const ids = runs.ordered.map(entry => entry.id);

// The chart's frame holds this many models, as the source sets it.
const chartSource = await readFile(path.resolve(import.meta.dirname, '..', 'src/components/leaderboard/LeaderboardChart.tsx'), 'utf8');
const constant = name => Number(chartSource.match(new RegExp(`const ${name} = (\\d+)`))[1]);
const MODELS_IN_FRAME = constant('MODELS_IN_FRAME');
const GROUP_MIN_WIDTH = constant('GROUP_MIN_WIDTH');
const RATE_AXIS_WIDTH = constant('RATE_AXIS_WIDTH');

async function openPage(width, height = 1000) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  return { page, errors };
}
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const rowKeys = board => board.locator('[data-lb-row]').evaluateAll(rows => rows.map(row => ({ key: row.dataset.lbRow, rank: Number(row.dataset.rank) })));
/** Whether a row is inside the visible height of the scrolling frame that holds it (and, with `inWindow`, of the window). A row may be wider than its frame. */
const inView = (locator, frame, inWindow = false) => locator.evaluate((node, [selector, window_]) => {
  const box = node.getBoundingClientRect();
  const holder = node.closest(selector).getBoundingClientRect();
  const inside = box.top >= holder.top - 1 && box.bottom <= holder.bottom + 1;
  return inside && (!window_ || (box.top >= 0 && box.bottom <= window.innerHeight));
}, [frame, inWindow]);

/**
 * The table of a result set: every model a row, ranks in order, a truthful count. A framed table
 * (the validation set) scrolls under its headings; any other shows every row at once.
 */
async function checkTable(page, label, framed = true) {
  const board = page.locator('[data-leaderboard-board]');
  const region = board.locator('.lb-scroll');
  const rows = await rowKeys(board);
  const total = rows.length;
  assert(total > 0, `${label}: the table has rows`);
  assert.equal(new Set(rows.map(row => row.key)).size, total, `${label}: every model once`);
  // Competition ranks: they never fall, the first is 1, and none is beyond its place in the list.
  rows.forEach((row, at) => assert(row.rank >= (rows[at - 1]?.rank ?? 1) && row.rank <= at + 1, `${label}: rank ${row.rank} at place ${at + 1}`));
  assert.equal(rows[0].rank, 1);
  if (framed) {
    const count = (await board.locator('[data-lb-count]').innerText()).trim();
    assert(count.startsWith(`${total} models`) || count.startsWith(`${total} of `), `${label}: the count "${count}" says how many models are listed`);
  } else {
    assert.equal(await board.locator('[data-lb-count]').count(), 0, `${label}: a table that shows every row has no count`);
  }

  const frame = await region.evaluate(node => ({ height: node.clientHeight, content: node.scrollHeight, window: window.innerHeight }));
  if (framed) assert(frame.height <= frame.window * 0.8 + 1, `${label}: the frame is at most 80% of the window high`);
  const tall = frame.content > frame.height + 1;
  if (!framed) assert.equal(tall, false, `${label}: every row shows, with no frame to scroll`);
  assert.equal(await board.locator('[data-lb-scroll-down]').count(), tall ? 1 : 0, `${label}: the count says to scroll exactly when the rows are taller than the frame`);
  if (tall) {
    await region.evaluate(node => { node.scrollTop = node.scrollHeight; });
    assert.equal(await region.evaluate(node => Math.abs(node.querySelector('thead th').getBoundingClientRect().top - node.getBoundingClientRect().top) <= 1), true, `${label}: the headings stay at the top of the frame`);
    assert.equal(await inView(board.locator('[data-lb-row]').last(), '.lb-scroll'), true, `${label}: the last row is reached inside the frame`);
    await region.evaluate(node => { node.scrollTop = 0; });
  }
  return { board, region, total, rows, tall };
}

// ---------------------------------------------------------------- the leaderboard: table, search, model group, chart
{
  const { page, errors } = await openPage(1440);
  await page.goto(new URL('index.html?release=v1.1.0#leaderboard', base).href, { waitUntil: 'networkidle' });
  await page.locator('[data-result-set="validation"]').waitFor();
  const { board, region, total, rows, tall } = await checkTable(page, 'validation');
  check(`leaderboard table: all ${total} models as rows, ranks in order${tall ? ', scrolling under the headings' : ''}`);

  // The CSV holds every entry.
  const pending = page.waitForEvent('download');
  await page.locator('[data-res-download]').click();
  const file = path.join(output, 'entry-lists-results.csv');
  await (await pending).saveAs(file);
  const records = (await readFile(file, 'utf8')).trim().split(/\r?\n/).slice(1);
  assert.equal(records.length, ids.length, 'the CSV has a line for every entry of the run index');
  check(`CSV: all ${records.length} entries`);

  // The last model is found by the search, with the rank it has in the whole list; another view starts at the top.
  const last = rows.at(-1);
  const name = await board.locator('[data-lb-row]').last().locator('[data-lb-name]').innerText();
  await region.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await board.getByRole('searchbox').fill(name);
  await page.waitForFunction(key => [...document.querySelectorAll('[data-lb-row]')].some(row => row.dataset.lbRow === key), last.key);
  const found = (await rowKeys(board)).find(row => row.key === last.key);
  assert.equal(found.rank, last.rank, 'the model keeps its rank while it is searched for');
  assert((await board.locator('[data-lb-count]').innerText()).includes(`of ${total} models`), 'the count says how many models there are in all');
  assert.equal(await region.evaluate(node => node.scrollTop), 0, 'another view starts at the first row');
  await board.getByRole('searchbox').fill('');
  check('search: the last model is shown with its rank; the view starts at the first row again');

  // The two model groups: each is a list of its own, and the two make up the whole.
  let grouped = 0;
  for (const group of ['Proprietary', 'Open-weight']) {
    await board.getByRole('radio', { name: group, exact: true }).click();
    grouped += (await checkTable(page, group)).total;
  }
  assert.equal(grouped, total, 'the two groups are all the models');
  await board.getByRole('radio', { name: 'All models', exact: true }).click();
  check('model groups: each lists its own models, and together they are every model');

  // The chart: every model, each group of bars as wide as with MODELS_IN_FRAME models in the frame, the effort under a name.
  const chart = page.locator('[data-leaderboard-chart]');
  const scroller = chart.locator('.lbch-scroll');
  await chart.scrollIntoViewIfNeeded();
  const ticks = await chart.locator('.lbch-tick').evaluateAll(nodes => nodes.map(node => ({ key: node.dataset.chartModel, effort: node.querySelector('[data-chart-effort]')?.textContent.trim() ?? null, centre: node.getBoundingClientRect().left + node.getBoundingClientRect().width / 2 })));
  assert.equal(new Set(ticks.map(tick => tick.key)).size, total, 'chart: every model of the table, once');
  const efforts = Object.fromEntries(await board.locator('[data-lb-row]').evaluateAll(nodes => nodes.map(row => [row.dataset.lbRow, row.querySelector('[data-lb-effort]')?.textContent.trim() ?? null])));
  assert(ticks.some(tick => tick.effort === '(high)'), 'chart: an entry with a reasoning effort shows it under its name');
  ticks.forEach(tick => assert.equal(tick.effort, efforts[tick.key], `chart and table agree on the effort of ${tick.key}`));
  const frameWidth = await scroller.evaluate(node => node.clientWidth);
  const group = ticks.length > 1 ? ticks[1].centre - ticks[0].centre : null;
  const wanted = Math.max(GROUP_MIN_WIDTH, (frameWidth - RATE_AXIS_WIDTH) / MODELS_IN_FRAME);
  if (group !== null) assert(Math.abs(group - wanted) < 1, `chart: a group of bars is ${group.toFixed(1)}px wide, ${wanted.toFixed(1)}px wanted`);
  const sideways = await scroller.evaluate(node => node.scrollWidth > node.clientWidth + 1);
  assert.equal(sideways, total > MODELS_IN_FRAME, `chart: it scrolls sideways exactly when it has more than ${MODELS_IN_FRAME} models`);
  assert.equal(await chart.locator('[data-chart-scroll-hint]').count(), sideways ? 1 : 0, 'chart: the hint shows exactly while it scrolls');
  if (sideways) {
    assert((await chart.locator('[data-chart-scroll-hint]').innerText()).includes(`all ${total} models`), 'chart: the hint names the number of models');
    // At the start, the first MODELS_IN_FRAME groups fill the frame and nothing of the next one shows.
    if (wanted > GROUP_MIN_WIDTH) {
      const right = await scroller.evaluate(node => node.getBoundingClientRect().right);
      assert(ticks[MODELS_IN_FRAME].centre - group / 2 >= right - 1, 'chart: the next group starts at the right edge of the frame');
    }
    // The rate axis stays in place while the bars scroll, level with the lines of the grid.
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    const levels = await chart.evaluate(node => ({
      lines: [...node.querySelectorAll('.recharts-cartesian-grid-horizontal line')].map(line => line.getBoundingClientRect().top).sort((a, b) => a - b),
      names: [...node.querySelectorAll('[data-chart-axis-fixed] span')].map(span => { const box = span.getBoundingClientRect(); return box.top + box.height / 2; }).sort((a, b) => a - b),
      left: node.querySelector('[data-chart-axis-fixed]').getBoundingClientRect().left - node.querySelector('.lbch-scroll').getBoundingClientRect().left,
    }));
    assert.equal(levels.names.length, levels.lines.length, 'chart: a fixed rate for every line of the grid');
    levels.names.forEach((y, at) => assert(Math.abs(y - levels.lines[at]) < 1.5, `chart: rate ${at} level with its grid line`));
    assert(Math.abs(levels.left) < 1, 'chart: the fixed rates are at the left edge of the frame');
  }
  check(`chart: all ${total} models, groups of ${group?.toFixed(1)}px (${MODELS_IN_FRAME} fill the frame)${sideways ? ', scrolling sideways past a fixed rate axis' : ''}`);

  // A name under the bars leads to the model's row: in view in the table's frame and in the window, marked, with the focus on its name.
  const tick = chart.locator('.lbch-tick').last();
  const target = await tick.getAttribute('data-chart-model');
  assert.equal(await tick.getAttribute('role'), 'button');
  await tick.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(key => document.activeElement?.closest('[data-lb-row]')?.dataset.lbRow === key, target);
  const row = board.locator('[data-lb-row][data-lb-marked]');
  assert.equal(await row.getAttribute('data-lb-row'), target, 'the row of the model is marked');
  await page.waitForTimeout(300);
  assert.equal(await inView(row, '.lb-scroll', true), true, 'and in view, in the frame and in the window');
  const first = await chart.locator('.lbch-tick').first().getAttribute('data-chart-model');
  await chart.scrollIntoViewIfNeeded();
  await chart.locator('.lbch-tick').first().click();
  await page.waitForFunction(key => document.activeElement?.closest('[data-lb-row]')?.dataset.lbRow === key, first);
  check('chart: a model name leads to its row of the table, by keyboard and by click');

  // Another view starts both the chart and the table from their first model.
  if (sideways) {
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await board.getByRole('radio', { name: 'Proprietary', exact: true }).click();
    await page.waitForTimeout(200);
    assert.equal(await scroller.evaluate(node => node.scrollLeft), 0, 'the chart starts from its first model in another view');
    await board.getByRole('radio', { name: 'All models', exact: true }).click();
    check('chart: another view starts from the first model');
  }
  await page.screenshot({ path: path.join(output, 'entry-lists-leaderboard-1440.png') });

  // The other result sets list every model the same way.
  await page.getByRole('tab', { name: /Test set/ }).click();
  await page.locator('[data-result-set="test"]').waitFor();
  const test = await checkTable(page, 'test set', false);
  assert.equal(await page.locator('[data-chart-scroll-hint]').count(), 0, 'test set: the chart shows every model');
  await page.goto(new URL('index.html?release=v1.0.0#results', base).href, { waitUntil: 'networkidle' });
  await page.locator('[data-leaderboard-board]').waitFor();
  const paper = await checkTable(page, 'paper', false);
  assert.equal(await page.locator('[data-chart-scroll-hint]').count(), 0, 'paper: the chart shows every model');
  await page.getByRole('radiogroup', { name: 'Columns', exact: true }).getByRole('radio', { name: 'Harnesses', exact: true }).click();
  await checkTable(page, 'paper, harness columns', false);
  check(`test set (${test.total} models) and the paper's result set (${paper.total} models, also with harness columns): every model shows at once, with no frame to scroll`);
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

// ---------------------------------------------------------------- the runs of a task: a linked entry in view
{
  const { page, errors } = await openPage(1440);
  const task = Object.keys(runs.file.cells)[0];
  const listed = ids.filter(id => runs.cellOf(task, id));
  const entry = listed.at(-1);
  await page.goto(new URL(`deep-dive.html?release=v1.1.0#task=${task}&section=trajectories&model=${entry}`, base).href, { waitUntil: 'load' });
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator(`[data-run="${entry}/${task}"]`).waitFor();
  const list = dialog.locator('[data-run-list]');
  assert.deepEqual(await list.locator('[data-run-row]').evaluateAll(nodes => nodes.map(node => node.dataset.runRow)), listed, 'every entry with a run of the task is a row');
  assert.equal(await dialog.locator(`[data-run-row="${entry}"]`).getAttribute('data-selected'), 'true', 'the linked entry is selected');
  assert.equal(await inView(dialog.locator(`[data-run-row="${entry}"]`), '[data-run-list]'), true, 'and its row is in view inside the list');
  const tall = await list.evaluate(node => node.scrollHeight > node.clientHeight + 1);
  if (tall) assert.equal(await list.evaluate(node => Math.abs(node.querySelector('thead th').getBoundingClientRect().top - node.getBoundingClientRect().top) <= 1), true, 'the headings stay at the top of the list');
  check(`runs of a task: all ${listed.length} entries; a link to the last one shows its row inside the list${tall ? ', under headings that stay' : ''}`);
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

// ---------------------------------------------------------------- the result explorer: every entry a column
{
  const { page, errors } = await openPage(1440);
  await page.goto(new URL('deep-dive.html?release=v1.1.0#result-explorer', base).href, { waitUntil: 'load' });
  const grid = page.locator('[data-runs-grid]');
  await grid.locator('tbody tr').first().waitFor();
  assert.equal(await grid.locator('thead .rg-model-head').count(), ids.length, 'every entry is a column');
  assert((await grid.locator('[data-rg-count]').innerText()).includes(`× ${ids.length} entries`), 'the count names every entry');
  const sideways = await grid.locator('.rg-scroll').evaluate(node => node.scrollWidth > node.clientWidth + 1);
  assert.equal(await grid.locator('[data-rg-scroll-hint]').count(), sideways ? 1 : 0, 'the hint shows exactly while the columns scroll');
  check(`result explorer: all ${ids.length} entries as columns${sideways ? ', scrolling sideways' : ''}`);
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

// ---------------------------------------------------------------- a phone-width window
{
  const { page, errors } = await openPage(390, 900);
  await page.goto(new URL('index.html?release=v1.1.0#leaderboard', base).href, { waitUntil: 'networkidle' });
  const board = page.locator('[data-leaderboard-board]');
  await board.locator('[data-lb-row]').first().waitFor();
  assert.equal(await page.locator('[data-leaderboard-chart] [data-chart-scroll-hint]').count(), 1, 'the chart scrolls sideways on a phone');
  assert.equal(await noOverflow(page), true, 'leaderboard: no sideways page scroll at 390');
  await page.screenshot({ path: path.join(output, 'entry-lists-leaderboard-390.png') });
  await page.goto(new URL('deep-dive.html?release=v1.1.0#result-explorer', base).href, { waitUntil: 'load' });
  const grid = page.locator('[data-runs-grid]');
  await grid.locator('tbody tr').first().waitFor();
  assert.equal(await noOverflow(page), true, 'result explorer: no sideways page scroll at 390');
  check('390 px: the frames scroll, and neither page scrolls sideways');
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

await browser.close();
console.log('All checks of the entry lists passed.');
