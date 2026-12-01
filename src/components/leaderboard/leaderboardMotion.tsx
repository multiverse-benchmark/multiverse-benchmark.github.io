import { Component, createRef, type ReactNode } from "react";

export const rankSlide = { duration: 420, easing: "ease-in-out" };

type BodyProps = { scoreKey: string; children: ReactNode };
type RowPositions = Map<HTMLTableRowElement, number>;

/** React keeps the keyed rows when sorting. Measure them on either side of that DOM move. */
export class RankedTableBody extends Component<BodyProps> {
  private body = createRef<HTMLTableSectionElement>();
  private slides: Animation[] = [];

  private positions(): RowPositions {
    const body = this.body.current!;
    const top = body.getBoundingClientRect().top;
    return new Map(Array.from(body.rows, row => [row, row.getBoundingClientRect().top - top]));
  }

  getSnapshotBeforeUpdate(previous: BodyProps) {
    return previous.scoreKey !== this.props.scoreKey ? this.positions() : null;
  }

  componentDidUpdate(_previous: BodyProps, _state: unknown, before: RowPositions | null) {
    if (!before) return;
    // The snapshot includes any unfinished slide. Start a new one from the displayed position.
    this.cancelSlides();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [row, top] of this.positions()) {
      const from = before.get(row);
      if (from === undefined || Math.abs(from - top) < 0.5) continue;
      this.slides.push(row.animate([{ translate: `0 ${from - top}px` }, { translate: "0 0" }], rankSlide));
    }
  }

  private cancelSlides() {
    this.slides.forEach(slide => slide.cancel());
    this.slides = [];
  }

  componentWillUnmount() {
    this.cancelSlides();
  }

  render() {
    return <tbody ref={this.body}>{this.props.children}</tbody>;
  }
}
