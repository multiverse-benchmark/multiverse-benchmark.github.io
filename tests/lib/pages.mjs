// What the browser suites share about pages of entries and about the runs the site serves.
//
// The views that list entries show them a page at a time (src/lib/pagination.ts), and the
// site holds the baselines plus whatever submitted entries it was built with. A suite
// therefore reads the page size from the source, the validation board from the generated
// file, and the run index and the run files from the served site, and walks the pages of a
// view where it needs every entry.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..', '..');

/** Entries on one page, as the page's source sets it. */
export const PAGE_SIZE = Number((await readFile(path.join(root, 'src/lib/pagination.ts'), 'utf8')).match(/ENTRIES_PER_PAGE = (\d+)/)[1]);
export const pageCountOf = items => Math.max(1, Math.ceil(items / PAGE_SIZE));
/** The entries of one page (from 0). */
export const pageSlice = (items, page) => items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

/** The validation board the site is built from: the baselines and the committed submissions (scripts/build_board.py). */
export async function validationBoard() {
  return JSON.parse(await readFile(path.join(root, 'src/data/leaderboard.v1.1.0.validation.json'), 'utf8')).set;
}

/** How many pages a pager has; a view whose entries fit on one page has no pager. */
export async function pagesOf(nav) {
  return (await nav.count()) ? Number(await nav.getAttribute('data-pages')) : 1;
}

/** Turn a pager to a page (from 1), by its own controls: first, then next. */
export async function goToPage(nav, page) {
  if (!(await nav.count())) return;
  if ((await nav.getAttribute('data-page')) !== '1') await nav.locator('[data-pager="first"]').click();
  for (let at = 1; at < page; at += 1) await nav.locator('[data-pager="next"]').click();
  if ((await nav.getAttribute('data-page')) !== String(page)) throw new Error(`the pager did not reach page ${page}`);
}

/** Run `visit(page)` (from 0) on every page of a view, return what the visits return in one list, and go back to the first page. */
export async function eachPage(nav, visit) {
  const pages = await pagesOf(nav);
  const all = [];
  for (let page = 0; page < pages; page += 1) {
    await goToPage(nav, page + 1);
    all.push(...((await visit(page)) ?? []));
  }
  await goToPage(nav, 1);
  return all;
}

/**
 * A run index with its entries as the views list them: in the leaderboard's order, by the
 * number of tasks passed, the file's order among equals. `names` gives the names of the models
 * that the index lists by id alone.
 */
export function readRunIndex(file, names = {}) {
  const entries = file.models.map(item => (typeof item === 'string'
    ? { id: item, modelId: item, harness: file.harness, name: names[item] ?? item }
    : { ...item, name: item.name ?? names[item.modelId] ?? item.modelId }));
  const column = new Map(entries.map((entry, at) => [entry.id, at]));
  const cellOf = (task, id) => file.cells[task]?.[column.get(id)] ?? null;
  const passed = entries.map((_, at) => Object.values(file.cells).filter(codes => codes[at]?.[0] === 'P').length);
  const ordered = entries.map((entry, at) => ({ entry, at })).sort((a, b) => passed[b.at] - passed[a.at] || a.at - b.at).map(({ entry }) => entry);
  return { file, entries, ordered, cellOf, passedOf: id => passed[column.get(id)] };
}

/** The run index the site serves. */
export async function servedRunIndex(base, names = {}) {
  return readRunIndex(await (await fetch(new URL('data/v1.1.0/runs/index.json', base))).json(), names);
}

/** One run file of the served site. */
export async function servedRunFile(base, entryId, task) {
  const response = await fetch(new URL(`data/v1.1.0/runs/${entryId}/${task}.json.gz`, base));
  if (!response.ok) throw new Error(`run file of ${entryId}/${task}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  return JSON.parse((bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString('utf8'));
}
