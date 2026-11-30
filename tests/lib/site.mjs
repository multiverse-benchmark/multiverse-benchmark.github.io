// What the browser suites share about the entries and the runs the site serves.
//
// The site holds the baselines plus whatever submitted entries it was built with, and every
// view lists all of them, in a frame that scrolls. A suite therefore reads the validation board
// from the generated file, and the run index and the run files from the served site.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..', '..');

/** The validation board the site is built from: the baselines and the committed submissions (scripts/build_board.py). */
export async function validationBoard() {
  return JSON.parse(await readFile(path.join(root, 'src/data/leaderboard.v1.1.0.validation.json'), 'utf8')).set;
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
