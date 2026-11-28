import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { pageCountOf, pageNumbers } from '@/lib/pagination';
import './paper.css';

/**
 * The pages of a list of entries: first, previous, the page numbers, next,
 * last. It draws nothing while the entries fit on one page.
 *
 * Every control is a button, so the keyboard reaches each one in turn; the
 * page shown is marked with aria-current. A step that reaches an end is then
 * disabled, and the focus moves to the number of the page shown, so a
 * keyboard user stays in the pager. `label` names what the pages are of
 * ("Pages of the leaderboard"), for the navigation landmark.
 */
export function Pager({ page, items, onChange, label, className = '' }: {
  /** The page shown, from 0. */
  page: number;
  /** How many entries there are in all. */
  items: number;
  onChange: (page: number) => void;
  label: string;
  className?: string;
}) {
  const count = pageCountOf(items);
  const nav = useRef<HTMLElement>(null);
  /** A control of this pager was used, so the focus belongs in it after the page has changed. */
  const used = useRef(false);
  useEffect(() => {
    if (!used.current) return;
    used.current = false;
    const active = document.activeElement;
    if (nav.current && (!nav.current.contains(active) || (active instanceof HTMLButtonElement && active.disabled))) {
      nav.current.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
    }
  }, [page]);
  if (count <= 1) return null;
  const go = (target: number) => { used.current = true; onChange(target); };
  const step = (name: string, target: number, icon: ReactNode, disabled: boolean) => (
    <button type="button" className="mv-pager-step" aria-label={name} title={name} disabled={disabled} data-pager={name.split(' ')[0].toLowerCase()} onClick={() => go(target)}>
      {icon}
    </button>
  );
  return (
    <nav ref={nav} className={`mv-pager ${className}`.trim()} aria-label={label} data-pager-nav data-page={page + 1} data-pages={count}>
      {step('First page', 0, <ChevronsLeft size={15} aria-hidden="true" />, page === 0)}
      {step('Previous page', page - 1, <ChevronLeft size={15} aria-hidden="true" />, page === 0)}
      <ol className="mv-pager-pages">
        {pageNumbers(page, count).map((at, position) => (
          at === null
            ? <li key={`gap-${position}`} className="mv-pager-gap" aria-hidden="true">…</li>
            : <li key={at}>
                <button type="button" className="mv-pager-page" aria-label={`Page ${at + 1} of ${count}`} aria-current={at === page ? 'page' : undefined} data-pager-page={at + 1} onClick={() => go(at)}>
                  {at + 1}
                </button>
              </li>
        ))}
      </ol>
      {step('Next page', page + 1, <ChevronRight size={15} aria-hidden="true" />, page >= count - 1)}
      {step('Last page', count - 1, <ChevronsRight size={15} aria-hidden="true" />, page >= count - 1)}
    </nav>
  );
}
