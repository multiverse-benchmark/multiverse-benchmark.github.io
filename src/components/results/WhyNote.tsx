import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';

/**
 * A short question after a statement ("Why?") that shows its answer on request.
 *
 * The answer shows while the pointer is over the question. A click, a tap or a
 * key press on the question keeps it open until the next one, the Escape key,
 * or a click elsewhere, so it works with a mouse, a keyboard and by touch. The
 * answer, one or more paragraphs (text, or text with links), is placed by the
 * stylesheet under the box that holds the question.
 */
export function WhyNote({ label, text }: { label: string; text: readonly ReactNode[] }) {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const id = useId();
  const open = pinned || hovered;

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setPinned(false);
      setHovered(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // A second click closes the answer although the pointer is still over the question.
  const toggle = () => {
    if (pinned) setHovered(false);
    setPinned(!pinned);
  };

  return (
    <span ref={root} className="res-why" data-res-why onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <button type="button" className="res-why-button" aria-expanded={open} aria-controls={id} onClick={toggle}>
        <Info size={14} strokeWidth={2} aria-hidden="true" />
        <span>{label}</span>
      </button>
      <span id={id} className="res-why-note" role="note" hidden={!open} data-res-why-note>
        {/* Paragraphs as blocks: the answer sits inside a paragraph of the callout. */}
        {text.map((paragraph, at) => (
          <span key={at} className="res-why-paragraph">
            {paragraph}
          </span>
        ))}
      </span>
    </span>
  );
}
