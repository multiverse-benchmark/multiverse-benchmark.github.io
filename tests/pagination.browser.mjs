// The pages of entries: every view that lists the entries of the leaderboard shows them a
// page at a time, with the same number on a page (src/lib/pagination.ts), and no entry is
// dropped: each is on exactly one page of each view.
//
// The suite reads what it expects from the served site itself, so it holds for the site as
// built and for a preview built with many more entries (scripts/tests/make_trial_entries.py):
//
//   BASE_URL=http://127.0.0.1:4173/ node tests/pagination.browser.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { PAGE_SIZE, eachPage, goToPage, pageCountOf, pagesOf, servedRunIndex } from './lib/pages.mjs';

const base = new URL(process.env.BASE_URL || 'http://127.0.0.1:4173/');
const output = process.env.QA_OUTPUT_DIR || 'artifacts/tests';
const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = modulePath ? await import(modulePath) : await import('playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined, headless: true, args: ['--no-sandbox'] });
await mkdir(output, { recursive: true });
const check = name => console.log(`PASS ${name}`);
const runs = await servedRunIndex(base);
const ids = runs.ordered.map(entry => entry.id);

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
const totalOf = async board => Number((await board.locator('[data-lb-count]').innerText()).match(/of (\d+) models/)[1]);

/** The table of a result set: every model on exactly one page, at most a page's worth on each, ranks in order, a truthful count. */
async function checkTable(page, label) {
  const board = page.locator('[data-leaderboard-board]');
  const pager = board.locator('.lb-pages [data-pager-nav]');
  const total = await totalOf(board);
  assert.equal(await pagesOf(pager), pageCountOf(total), `${label}: as many pages as ${total} models need`);
  const rows = await eachPage(pager, async at => {
    const shown = await rowKeys(board);
    assert(shown.length > 0 && shown.length <= PAGE_SIZE, `${label}, page ${at + 1}: at most ${PAGE_SIZE} models`);
    const last = Math.min(total, (at + 1) * PAGE_SIZE);
    // A list narrowed to a model group goes on to say how many models there are in all.
    assert((await board.locator('[data-lb-count]').innerText()).trim().startsWith(`Showing ${at * PAGE_SIZE + 1}–${last} of ${total} models`), `${label}, page ${at + 1}: the count says which models are shown`);
    return shown;
  });
  assert.equal(new Set(rows.map(row => row.key)).size, total, `${label}: every model is on one page, and on one only`);
  assert.equal(rows.length, total);
  // Competition ranks: they never fall, the first is 1, and none is beyond its place in the list.
  rows.forEach((row, at) => assert(row.rank >= (rows[at - 1]?.rank ?? 1) && row.rank <= at + 1, `${label}: rank ${row.rank} at place ${at + 1}`));
  assert.equal(rows[0].rank, 1);
  return { board, pager, total, rows };
}

// ---------------------------------------------------------------- the leaderboard: table, search, model group, chart
{
  const { page, errors } = await openPage(1440);
  await page.goto(new URL('index.html?release=v1.1.0#leaderboard', base).href, { waitUntil: 'networkidle' });
  await page.locator('[data-result-set="validation"]').waitFor();
  const { board, pager, total, rows } = await checkTable(page, 'validation');
  check(`leaderboard table: ${total} models on ${pageCountOf(total)} page(s) of at most ${PAGE_SIZE}, ranks in order across the pages`);

  // The CSV holds every entry, whatever page is shown.
  const pending = page.waitForEvent('download');
  await page.locator('[data-res-download]').click();
  const file = path.join(output, 'pagination-results.csv');
  await (await pending).saveAs(file);
  const records = (await readFile(file, 'utf8')).trim().split(/\r?\n/).slice(1);
  assert.equal(records.length, ids.length, 'the CSV has a line for every entry of the run index');
  check(`CSV: all ${records.length} entries`);

  if (total > PAGE_SIZE) {
    // The pager by keyboard: Enter on "Last page" turns to it, and the focus stays in the pager, on the page shown.
    await pager.locator('[data-pager="last"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await pager.getAttribute('data-page'), String(pageCountOf(total)), 'Enter on "Last page" turns to the last page');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-current')), 'page', 'the focus is on the number of the page shown');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Space');
    assert.equal(await pager.getAttribute('data-page'), String(pageCountOf(total) - 1), 'a page number is reached with Tab and turned to with Space');
    assert.equal(await pager.getAttribute('aria-label'), 'Pages of the leaderboard');
    check('pager: usable from the keyboard, the focus stays in it at an end');

    // A model of the last page is found by the search, with the rank it has in the whole list.
    await goToPage(pager, pageCountOf(total));
    const last = rows.at(-1);
    const name = await board.locator('[data-lb-row]').last().locator('[data-lb-name]').innerText();
    await board.getByRole('searchbox').fill(name);
    await page.waitForFunction(key => [...document.querySelectorAll('[data-lb-row]')].some(row => row.dataset.lbRow === key), last.key);
    const found = (await rowKeys(board)).find(row => row.key === last.key);
    assert.equal(found.rank, last.rank, 'the model keeps its rank while it is searched for');
    assert((await board.locator('[data-lb-count]').innerText()).includes(`(${total} in total)`), 'the count says how many models there are in all');
    await board.getByRole('searchbox').fill('');
    assert.equal(await pagesOf(pager) > 1 ? await pager.getAttribute('data-page') : '1', '1', 'another view starts at its first page');
    check('search: a model of the last page is shown with its rank; the view then starts at page 1 again');
  }

  // The two model groups: each is a list of its own, with its own pages, and the two make up the whole.
  let grouped = 0;
  for (const group of ['Proprietary', 'Open-weight']) {
    await board.getByRole('radio', { name: group, exact: true }).click();
    grouped += (await checkTable(page, group)).total;
  }
  assert.equal(grouped, total, 'the two groups are all the models');
  await board.getByRole('radio', { name: 'All models', exact: true }).click();
  check('model groups: each pages on its own, and together they are every model');

  // The chart: the same number of models on a page, every model on one page, the effort under a name.
  const chart = page.locator('[data-leaderboard-chart]');
  const chartPager = chart.locator('[data-pager-nav]');
  const charted = await eachPage(chartPager, async () => {
    const ticks = await chart.locator('.lbch-tick').evaluateAll(nodes => nodes.map(node => ({ key: node.dataset.chartModel, effort: node.querySelector('[data-chart-effort]')?.textContent.trim() ?? null })));
    assert(ticks.length > 0 && ticks.length <= PAGE_SIZE, `chart: at most ${PAGE_SIZE} models on a page`);
    return ticks;
  });
  assert.equal(new Set(charted.map(tick => tick.key)).size, total, 'chart: every model is on one page, and on one only');
  assert.equal(await pagesOf(chartPager), pageCountOf(total));
  if (total > PAGE_SIZE) assert.equal((await chart.locator('[data-chart-count]').innerText()).trim(), `Models 1–${PAGE_SIZE} of ${total}`, 'chart: the count says which models are shown');
  // The reasoning effort of a run is under the name, as the table shows it after the name.
  const efforts = Object.fromEntries(await eachPage(pager, () => board.locator('[data-lb-row]').evaluateAll(rows => rows.map(row => [row.dataset.lbRow, row.querySelector('[data-lb-effort]')?.textContent.trim() ?? null]))));
  assert(charted.some(tick => tick.effort === '(high)'), 'chart: an entry with a reasoning effort shows it under its name');
  charted.forEach(tick => assert.equal(tick.effort, efforts[tick.key], `chart and table agree on the effort of ${tick.key}`));
  check(`chart: ${total} models on ${pageCountOf(total)} page(s), each with the reasoning effort the table shows`);

  // A name under the bars leads to the model's row: its page of the table, in view, marked, with the focus on its name.
  await goToPage(chartPager, await pagesOf(chartPager));
  const tick = chart.locator('.lbch-tick').last();
  const target = await tick.getAttribute('data-chart-model');
  assert.equal(await tick.getAttribute('role'), 'button');
  await tick.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(key => document.activeElement?.closest('[data-lb-row]')?.dataset.lbRow === key, target);
  const at = rows.findIndex(row => row.key === target);
  if (total > PAGE_SIZE) assert.equal(await pager.getAttribute('data-page'), String(Math.floor(at / PAGE_SIZE) + 1), 'the table turned to the page of the model');
  const row = board.locator('[data-lb-row][data-lb-marked]');
  assert.equal(await row.getAttribute('data-lb-row'), target, 'the row of the model is marked');
  assert.equal(await row.evaluate(node => { const box = node.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight; }), true, 'and in view');
  // The same by a click, on a model of the first page.
  await goToPage(chartPager, 1);
  const first = await chart.locator('.lbch-tick').first().getAttribute('data-chart-model');
  await chart.locator('.lbch-tick').first().click();
  await page.waitForFunction(key => document.activeElement?.closest('[data-lb-row]')?.dataset.lbRow === key, first);
  check('chart: a model name leads to its row of the table, by keyboard and by click');

  // The chart and the table show the same page: turning either turns both, and in the default ranking they hold the same models.
  if (total > PAGE_SIZE) {
    const modelsOf = async () => ({
      chart: await chart.locator('.lbch-tick').evaluateAll(nodes => nodes.map(node => node.dataset.chartModel)),
      table: await board.locator('[data-lb-row]').evaluateAll(nodes => nodes.map(node => node.dataset.lbRow)),
    });
    await goToPage(pager, 2);
    assert.equal(await chartPager.getAttribute('data-page'), '2', 'the chart follows the page of the table');
    let shown = await modelsOf();
    assert.deepEqual(shown.chart, shown.table, 'the chart and the table show the same models on page 2');
    await goToPage(chartPager, 1);
    assert.equal(await pager.getAttribute('data-page'), '1', 'the table follows the page of the chart');
    shown = await modelsOf();
    assert.deepEqual(shown.chart, shown.table, 'and on page 1');
    check('chart and table: one page for both, turned from either');

    // Ranked by another column the table has another order than the chart, and each turns its own page.
    const sorts = board.locator('[data-lb-sort]');
    const average = await sorts.first().getAttribute('data-lb-sort');
    let independent = false;
    for (const key of (await sorts.evaluateAll(nodes => nodes.map(node => node.dataset.lbSort))).slice(1)) {
      await board.locator(`[data-lb-sort="${key}"]`).click();
      await page.waitForTimeout(300);
      // Every model in each one's order: only where the orders differ are the pages apart.
      const tableOrder = (await eachPage(pager, () => board.locator('[data-lb-row]').evaluateAll(nodes => nodes.map(node => node.dataset.lbRow)))).flat();
      await goToPage(pager, 1);
      const chartOrder = (await eachPage(chartPager, () => chart.locator('.lbch-tick').evaluateAll(nodes => nodes.map(node => node.dataset.chartModel)))).flat();
      await goToPage(chartPager, 1);
      if (tableOrder.join() === chartOrder.join()) continue;
      assert.equal(await pager.getAttribute('data-page'), '1', 'turning the chart left the table on its page');
      await goToPage(pager, 2);
      assert.equal(await chartPager.getAttribute('data-page'), '1', 'turning the table left the chart on its page');
      independent = true;
      break;
    }
    await board.locator(`[data-lb-sort="${average}"]`).click();
    await page.waitForTimeout(300);
    assert.equal(await pager.getAttribute('data-page'), '1');
    await goToPage(pager, 2);
    assert.equal(await chartPager.getAttribute('data-page'), '2', 'ranked by the average again, the two share a page again');
    await goToPage(pager, 1);
    if (independent) check('chart and table: each turns its own page while the table is ranked by another column');
  }
  await page.screenshot({ path: path.join(output, 'pagination-leaderboard-1440.png') });

  // The other result sets page the same way.
  await page.getByRole('tab', { name: /Test set/ }).click();
  await page.locator('[data-result-set="test"]').waitFor();
  const test = await checkTable(page, 'test set');
  await page.goto(new URL('index.html?release=v1.0.0#results', base).href, { waitUntil: 'networkidle' });
  await page.locator('[data-leaderboard-board]').waitFor();
  const paper = await checkTable(page, 'paper');
  await page.getByRole('radiogroup', { name: 'Columns', exact: true }).getByRole('radio', { name: 'Harnesses', exact: true }).click();
  await checkTable(page, 'paper, harness columns');
  check(`test set (${test.total} models) and the paper's result set (${paper.total} models, also with harness columns): every model on one page`);
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

// ---------------------------------------------------------------- the runs of a task: the page of a linked entry
{
  const { page, errors } = await openPage(1440);
  const task = Object.keys(runs.file.cells)[0];
  const listed = ids.filter(id => runs.cellOf(task, id));
  const entry = listed.at(-1);
  await page.goto(new URL(`deep-dive.html?release=v1.1.0#task=${task}&section=trajectories&model=${entry}`, base).href, { waitUntil: 'load' });
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator(`[data-run="${entry}/${task}"]`).waitFor();
  const pager = dialog.locator('[data-run-pages] [data-pager-nav]');
  assert.equal(await dialog.locator(`[data-run-row="${entry}"]`).getAttribute('data-selected'), 'true', 'the linked entry is on the page shown');
  if (listed.length > PAGE_SIZE) {
    assert.equal(await pager.getAttribute('data-page'), String(pageCountOf(listed.length)), 'the list opened on the page of the linked entry');
    assert.equal((await dialog.locator('[data-run-count]').innerText()).trim(), `Entries ${(pageCountOf(listed.length) - 1) * PAGE_SIZE + 1 === listed.length ? listed.length : `${(pageCountOf(listed.length) - 1) * PAGE_SIZE + 1}–${listed.length}`} of ${listed.length}`);
    // Turning the page leaves the selected run where it is.
    await goToPage(pager, 1);
    assert.equal(await dialog.locator(`[data-run="${entry}/${task}"]`).count(), 1, 'the run shown stays while the list is turned');
  }
  check(`runs of a task: a link to the last of ${listed.length} entries opens its page of the list`);
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

// ---------------------------------------------------------------- a phone-width window
{
  const { page, errors } = await openPage(390, 900);
  await page.goto(new URL('index.html?release=v1.1.0#leaderboard', base).href, { waitUntil: 'networkidle' });
  const board = page.locator('[data-leaderboard-board]');
  await board.locator('[data-lb-row]').first().waitFor();
  for (const pager of [board.locator('.lb-pages [data-pager-nav]'), page.locator('[data-leaderboard-chart] [data-pager-nav]')]) {
    if (!(await pager.count())) continue;
    await pager.scrollIntoViewIfNeeded();
    assert.equal(await pager.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= window.innerWidth; }), true, 'the pager fits the window');
    await goToPage(pager, await pagesOf(pager));
  }
  assert.equal(await noOverflow(page), true, 'leaderboard: no sideways page scroll at 390');
  await page.screenshot({ path: path.join(output, 'pagination-leaderboard-390.png') });
  await page.goto(new URL('deep-dive.html?release=v1.1.0#result-explorer', base).href, { waitUntil: 'load' });
  const grid = page.locator('[data-runs-grid]');
  await grid.locator('tbody tr').first().waitFor();
  await grid.scrollIntoViewIfNeeded();
  const gridPager = grid.locator('[data-pager-nav]');
  if (await gridPager.count()) {
    assert.equal(await gridPager.evaluate(node => { const box = node.getBoundingClientRect(); return box.left >= 0 && box.right <= window.innerWidth; }), true, 'the pager of the result explorer fits the window');
    await goToPage(gridPager, await pagesOf(gridPager));
    assert((await grid.locator('[data-rg-count]').innerText()).includes(`of ${ids.length}`), 'the count names the entries shown');
  }
  assert.equal(await noOverflow(page), true, 'result explorer: no sideways page scroll at 390');
  await grid.screenshot({ path: path.join(output, 'pagination-result-explorer-390.png') });
  check('390 px: the pagers fit, and neither page scrolls sideways');
  assert.deepEqual(errors, [], 'no page errors');
  await page.close();
}

await browser.close();
console.log('All checks of the pages passed.');
