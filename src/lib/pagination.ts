/**
 * Pages of entries.
 *
 * Every view that lists the entries of the leaderboard shows them a page at a
 * time, with the same number on a page: the ranked table, the bar chart, the
 * columns of the result explorer, and the list of runs of a task. An entry
 * that is not on the page shown is on another page, never dropped.
 */

/**
 * Entries on one page, in every view. This is the number to change for
 * another page size.
 */
export const ENTRIES_PER_PAGE = 10;

/** How many pages `items` entries take; an empty list still has its one page. */
export const pageCountOf = (items: number): number => Math.max(1, Math.ceil(items / ENTRIES_PER_PAGE));

/** The page (from 0) that holds the entry at `index`. */
export const pageOfIndex = (index: number): number => Math.max(0, Math.floor(index / ENTRIES_PER_PAGE));

/** A requested page, kept inside the pages that `items` entries have. */
export const clampPage = (page: number, items: number): number => Math.min(Math.max(0, page), pageCountOf(items) - 1);

/** The entries of one page. */
export const pageSlice = <T>(items: readonly T[], page: number): T[] =>
  items.slice(page * ENTRIES_PER_PAGE, (page + 1) * ENTRIES_PER_PAGE);

/** "11–20 of 58": which entries a page holds, counted from 1. */
export function pageRange(page: number, items: number): string {
  const first = page * ENTRIES_PER_PAGE + 1;
  const last = Math.min(items, (page + 1) * ENTRIES_PER_PAGE);
  return first === last ? `${first} of ${items}` : `${first}–${last} of ${items}`;
}

/**
 * The page numbers a pager offers (from 0): the first and the last page, the
 * page shown and the one on each side of it. `null` stands for the pages left
 * out between two of them. Up to seven pages are all offered.
 */
export function pageNumbers(page: number, count: number): (number | null)[] {
  if (count <= 7) return Array.from({ length: count }, (_, at) => at);
  const wanted = new Set([0, count - 1, page - 1, page, page + 1].filter(at => at >= 0 && at < count));
  // Near an end, show the same number of pages as in the middle, so the pager keeps its width.
  if (page <= 2) [1, 2, 3].forEach(at => wanted.add(at));
  if (page >= count - 3) [count - 2, count - 3, count - 4].forEach(at => wanted.add(at));
  const numbers: (number | null)[] = [];
  let previous = -1;
  for (const at of [...wanted].sort((a, b) => a - b)) {
    // A gap of one page shows that page, not a mark that hides only it.
    if (at - previous === 2) numbers.push(previous + 1);
    else if (at - previous > 2) numbers.push(null);
    numbers.push(at);
    previous = at;
  }
  return numbers;
}
