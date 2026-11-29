import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ErrorBar,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  usePlotArea,
  XAxis,
  YAxis,
  type LabelProps,
} from "recharts";
import { effortLabel } from "@/lib/runDetails";
import { HARNESS_COLORS, SETTING_COLORS } from "@/lib/taskSettingStyle";
import {
  BEST_HARNESS,
  formatPoints,
  printedRate,
  scoreFor,
  type BoardColumn,
  type ColumnAxis,
  type ModelRow,
} from "@/lib/leaderboardFilters";
import type { HarnessOption, TaskSettingFilter } from "@/types/platform";

/** Characters per line of a model name under its bars, and under a narrower group of bars. */
const LINE_LIMIT = 14;
const NARROW_LINE_LIMIT = 11;
/**
 * How many models fill the frame of a chart that scrolls (`framed`). A group of bars is as wide
 * as it is with this many models in the frame, whatever the number of models: more of them
 * scroll sideways inside the frame, and fewer leave the rest of the frame empty.
 */
const MODELS_IN_FRAME = 12;
/** The width of a group from which a name wraps at LINE_LIMIT characters; a narrower group wraps sooner. */
const WIDE_GROUP_WIDTH = 84;
/**
 * The least width a model's group of bars may have, in every chart: twelve models then fit the
 * frame of a laptop screen, and only a narrower frame (a phone) scrolls them sideways.
 */
const GROUP_MIN_WIDTH = 69;
/** Room for the rate axis on the left. */
const RATE_AXIS_WIDTH = 48;
/** The rates the axis names. */
const RATE_TICKS = [0, 25, 50, 75, 100];
/** Above the plot, and between the names and the lower edge. */
const PLOT_MARGIN = { top: 18, bottom: 4 };

/**
 * The height of the chart's horizontal scrollbar in this browser: 0 where scrollbars float over
 * the content (macOS by default), about 10px where they take room.
 */
function scrollbarHeight(): number {
  const probe = document.createElement("div");
  probe.className = "lbch-scroll";
  probe.style.cssText = "position:absolute;top:-9999px;left:0;width:100px;height:100px;overflow-x:scroll";
  probe.appendChild(document.createElement("div")).style.cssText = "width:200px;height:1px";
  document.body.appendChild(probe);
  const height = probe.offsetHeight - probe.clientHeight;
  probe.remove();
  return height;
}

/**
 * Whether a wheel event comes from the wheel of a mouse rather than a trackpad. Browsers do not say,
 * so this reads the steps: a mouse wheel turns in notches, which Firefox counts in lines and Chrome
 * and Safari in steps of 120 of the older wheelDeltaY; a trackpad sends small steps in pixels, and
 * Chrome and Safari give it a wheelDeltaY of exactly -3 times deltaY.
 */
function fromMouseWheel(event: WheelEvent): boolean {
  if (event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return true;
  const legacy = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  if (typeof legacy !== "number" || legacy === 0) return false;
  return legacy % 120 === 0 && legacy !== -3 * event.deltaY;
}

/** Split a model name into at most two short lines, ellipsising what doesn't fit. */
function nameLines(name: string, limit: number): string[] {
  const base = name.split(" (")[0].split("/").pop() ?? name;
  const lines: string[] = [];
  let current = "";
  for (const word of base.split(" ")) {
    if (current && `${current} ${word}`.length > limit) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  lines.push(current);
  const clipped = lines.slice(0, 2).map((line) =>
    line.length > limit ? `${line.slice(0, limit - 1)}…` : line,
  );
  if (lines.length > 2) clipped[1] = `${clipped[1].replace(/…$/, "")}…`;
  return clipped;
}

/** What the chart knows of a model besides its bars: its row of the table, and the reasoning effort of its run. */
interface TickModel { key: string; effort: string | null }

interface TickProps {
  x?: number;
  y?: number;
  payload?: { value: string };
  /** By model name, as the axis has it. */
  models?: Map<string, TickModel>;
  /** Shows a model's row in the table. */
  onSelect?: (rowKey: string) => void;
  /** Characters per line of the name. */
  lineLimit?: number;
}

/**
 * The name of a model under its bars, with the reasoning effort of its run on
 * a line of its own, as the table shows it after the name. The name is a
 * control: it takes the reader to the model's row in the table.
 */
function ModelTick({ x = 0, y = 0, payload, models, onSelect, lineLimit = LINE_LIMIT }: TickProps) {
  const name = payload?.value ?? "";
  // An empty place of a frame that is not full has no name.
  if (isEmptyPlace(name)) return null;
  const lines = nameLines(name, lineLimit);
  const model = models?.get(name);
  const select = model && onSelect ? () => onSelect(model.key) : undefined;
  const onKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (!select || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    select();
  };
  return (
    <g
      className="lbch-tick"
      data-model={name}
      data-chart-model={model?.key}
      transform={`translate(${x},${y})`}
      {...(select ? { role: "button", tabIndex: 0, "aria-label": `Show ${name} in the table`, onClick: select, onKeyDown } : {})}
    >
      {select && <title>Show {name} in the table</title>}
      {/* 11px: the longest line of a name (LINE_LIMIT characters) then fits the narrowest group of bars. */}
      <text textAnchor="middle" fill="var(--mv-ink-2)" fontSize={11}>
        {lines.map((line, i) => (
          <tspan key={i} x={0} dy={i === 0 ? 15 : 13}>
            {line}
          </tspan>
        ))}
        {model?.effort && (
          <tspan className="lbch-tick-effort" data-chart-effort={model.effort} x={0} dy={13} fill="var(--mv-ink-3)">
            ({model.effort})
          </tspan>
        )}
      </text>
    </g>
  );
}

interface LeaderboardChartProps {
  /**
   * The models in the chart's order. The order does not depend on what is
   * selected, so a selection never moves a model: it changes which bars stand
   * out, or which numbers the bars show.
   */
  rows: ModelRow[];
  runCount: number;
  /** The table's columns; task-setting charts include Average, while harness charts omit Best. */
  columns: BoardColumn[];
  /** The selected column. A series with this key is drawn in full, with its values, and the others recede. */
  selectedKey: string;
  axis: ColumnAxis;
  /** One sentence on what the bars are, for the selected harness or task setting. */
  subtitle: string;
  harnesses: HarnessOption[];
  /** Names the view on show; when it changes, the chart starts from its first model again. */
  viewKey: string;
  /**
   * Whether the chart is a frame of MODELS_IN_FRAME models that scrolls sideways, for a board
   * that grows with submissions. Otherwise the groups share the frame and every model shows.
   */
  framed: boolean;
  /** Shows a model's row in the table; the names under the bars call it. */
  onSelectModel?: (rowKey: string) => void;
}

type Datum = Record<string, string | number | [number, number] | undefined>;

/**
 * The chart always has the places of a full frame, so that the bars of two
 * models are as wide as the bars of twelve. The places after the last model
 * are empty: a name of zero-width spaces, which draws nothing, and no value.
 */
const EMPTY_PLACE = "\u200b";
const isEmptyPlace = (name: unknown): boolean => typeof name === "string" && name.length > 0 && name.split(EMPTY_PLACE).join("") === "";
const emptyPlaces = (filled: number): Datum[] =>
  Array.from({ length: Math.max(0, MODELS_IN_FRAME - filled) }, (_, at) => ({ name: EMPTY_PLACE.repeat(at + 1) }));

function intervalFor(datum: Datum, key: string): [number, number] | undefined {
  const interval = datum[`${key}:ci95`];
  return Array.isArray(interval) ? interval : undefined;
}

/** Selected means sit above their confidence interval, including on a resized plot. */
function RateLabel({ value, viewBox, index, data, columnKey }: LabelProps & { data: Datum[]; columnKey: string }) {
  const plot = usePlotArea();
  if (!plot || typeof value !== "number" || index === undefined || !viewBox || !("x" in viewBox) || !("width" in viewBox)) return null;
  const datum = data[index];
  if (!datum || typeof viewBox.x !== "number" || typeof viewBox.width !== "number") return null;
  const upper = intervalFor(datum, columnKey)?.[1] ?? value;
  const y = plot.y + plot.height * (1 - upper / 100) - 6;
  return <text x={viewBox.x + viewBox.width / 2} y={y} textAnchor="middle" className="lbch-value-label">
    {datum[`${columnKey}:label`] as string}
  </text>;
}

const colorOf = (axis: ColumnAxis, key: string): string =>
  axis === "settings"
    ? SETTING_COLORS[key as TaskSettingFilter] ?? "var(--mv-ink-2)"
    : HARNESS_COLORS[key] ?? "var(--mv-ink-2)";

/**
 * The table's numbers as grouped bars: one group per model, one bar per column
 * (task setting or harness). The models keep one order whatever is selected.
 * A framed chart holds MODELS_IN_FRAME of them and the rest scroll sideways
 * inside it, past the rate axis, which stays in place. An unframed chart
 * shows every model; only a frame too narrow for them (a phone) scrolls.
 */
export function LeaderboardChart({ rows, runCount, columns, selectedKey, axis, subtitle, harnesses, viewKey, framed, onSelectModel }: LeaderboardChartProps) {
  const series = columns.filter((column) => !column.summary || (axis === "settings" && column.setting === "all"));
  const harnessLabel = (id: string) => harnesses.find((h) => h.id === id)?.label ?? id;
  // A model with no result in any of the columns has no bars and takes no place.
  const shown = rows.filter((row) => series.some((column) => scoreFor(row, column.harness, column.setting)));
  // One series selected: it is drawn in full with its values, and the rest recede.
  const single = series.some((column) => column.key === selectedKey);

  /*
   * The width of the frame, which follows the window. Whether the plot is wider, and so scrolls
   * sideways, follows from it (below): read off the page, it would catch the drawing of the
   * previous result set, which is wider for a moment while the chart redraws.
   */
  const scroller = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  // The frame keeps room for a scrollbar on every board (leaderboard.css, .lbch-scroll).
  const [scrollbar, setScrollbar] = useState(0);
  useLayoutEffect(() => setScrollbar(scrollbarHeight()), []);
  const empty = shown.length === 0 || series.length === 0;
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setFrameWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [empty]);
  /* Another view starts from its first model. */
  useLayoutEffect(() => {
    scroller.current?.scrollTo({ left: 0 });
  }, [viewKey]);
  /*
   * The wheel of a mouse, which cannot scroll sideways, moves the bars sideways. A turn of the wheel
   * that moves them stops at their end; the next turn scrolls the page. A trackpad and a touch screen
   * scroll sideways on their own and keep the browser's behaviour, as does a zoom with the Control key.
   */
  useEffect(() => {
    const element = scroller.current;
    if (!element || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    // One turn of the wheel is a run of events with short gaps between them.
    let lastWheel = -Infinity;
    let turnMovesChart = false;
    let turnOverTip = false;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || !fromMouseWheel(event)) return;
      const sameTurn = event.timeStamp - lastWheel < 400;
      lastWheel = event.timeStamp;
      // Over the tooltip of a model the wheel scrolls the tooltip, and a turn that starts there leaves the bars where they are.
      const overTip = event.target instanceof Element && event.target.closest(".lbch-tip") !== null;
      if (!sameTurn) turnOverTip = overTip;
      if (overTip) return;
      if (turnOverTip) {
        event.preventDefault();
        return;
      }
      const room = element.scrollWidth - element.clientWidth;
      if (room <= 1) return;
      // A wheel may count in lines or pages instead of pixels.
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1);
      const next = Math.min(room, Math.max(0, element.scrollLeft + delta));
      const moves = Math.abs(next - element.scrollLeft) >= 0.5;
      if (!sameTurn) turnMovesChart = moves;
      event.preventDefault();
      if (turnMovesChart) {
        if (moves) element.scrollLeft = next;
      } else {
        // A turn that starts with the bars at their end scrolls the page; Chrome does not always pass
        // it on by itself after a turn that moved them.
        window.scrollBy({ top: delta });
      }
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [empty]);

  // Under each group of bars: the model's name and the reasoning effort of the run the bars show.
  const tickModels = new Map<string, TickModel>(shown.map((row) => {
    const run = series.map((column) => scoreFor(row, column.harness, column.setting)?.run).find(Boolean) ?? row.best;
    return [row.best.name, { key: row.key, effort: effortLabel(run.runDetails) }];
  }));

  const data: Datum[] = shown.map((row) => {
    const datum: Datum = { name: row.best.name };
    for (const column of series) {
      const score = scoreFor(row, column.harness, column.setting);
      if (!score) continue;
      const mean = score.results.successRate * 100;
      datum[column.key] = mean;
      datum[`${column.key}:label`] = printedRate(score.results);
      datum[`${column.key}:n`] = score.results.samples;
      if (score.results.sdText != null) datum[`${column.key}:sd`] = score.results.sdText;
      if (score.results.ci95) {
        const [lower, upper] = score.results.ci95;
        datum[`${column.key}:ci95`] = [lower, upper];
        // Recharts takes distances from the mean. A tuple also preserves a real zero-width interval.
        datum[`${column.key}:error`] = [Math.max(0, mean - Math.max(0, lower)), Math.max(0, Math.min(100, upper) - mean)];
      }
      if (column.harness === BEST_HARNESS) datum[`${column.key}:h`] = harnessLabel(score.run.harnessType || "none");
    }
    return datum;
  });
  // What the chart lays out: the models, and in a framed chart empty places up to a full frame.
  const places = framed ? [...data, ...emptyPlaces(data.length)] : data;
  // The width of a group, by one rule for every chart; names wrap sooner in a narrower one.
  const groupWidth = Math.max(GROUP_MIN_WIDTH, (frameWidth - RATE_AXIS_WIDTH) / (framed ? MODELS_IN_FRAME : places.length));
  const lineLimit = groupWidth >= WIDE_GROUP_WIDTH ? LINE_LIMIT : NARROW_LINE_LIMIT;
  // A chart wider than its frame scrolls sideways; the frame says so while it does.
  const scrollable = frameWidth > 0 && RATE_AXIS_WIDTH + places.length * groupWidth > frameWidth + 1;
  // Two lines of a name and a third for the reasoning effort, also on a board whose runs have none,
  // so that the bars are as tall on every board and keep their height when the result set changes.
  const namesHeight = 61;

  const title = axis === "settings" ? "Success rate by task setting" : "Success rate by harness";
  const hasIntervals = data.some((datum) => series.some((column) => intervalFor(datum, column.key)));
  const showsBestHarness = series.some((column) => column.harness === BEST_HARNESS);

  return (
    <div className="lbch mv-card" data-leaderboard-chart data-chart-axis={axis} style={{ "--lbch-scrollbar": `${scrollbar}px` } as CSSProperties}>
      <div className="lbch-head">
        <div>
          <h3 className="lbch-title">{title}</h3>
          <p className="lbch-subtitle">
            {subtitle}
          </p>
          {hasIntervals && <p className="lbch-uncertainty" data-chart-uncertainty>
            Error bars: 95% task-bootstrap confidence intervals (10,000 resamples within task setting).
            {showsBestHarness && " Each interval is conditional on the selected best harness; it does not include uncertainty from choosing the harness."}
          </p>}
        </div>
        <ul className="lbch-legend" aria-label="Legend">
          {series.map((column) => (
            <li key={column.key} title={column.title} data-receded={single && column.key !== selectedKey}>
              <span className="lbch-swatch" style={{ background: colorOf(axis, column.key) }} aria-hidden />
              <b>{column.label}</b>
              {column.name !== column.label && <span>{column.name}</span>}
            </li>
          ))}
        </ul>
      </div>
      {data.length === 0 || series.length === 0 ? (
        <p className="lbch-empty">No results to chart</p>
      ) : (
        <div className="lbch-frame">
        {/* The rate axis of the plot scrolls away with the bars, so the frame shows it again, in place. */}
        {scrollable && (
          <div className="lbch-axis" style={{ width: RATE_AXIS_WIDTH }} aria-hidden data-chart-axis-fixed>
            <div style={{ top: PLOT_MARGIN.top, bottom: PLOT_MARGIN.bottom + namesHeight }}>
              {RATE_TICKS.map((rate) => <span key={rate} style={{ bottom: `${rate}%` }}>{rate}%</span>)}
            </div>
          </div>
        )}
        <div
          ref={scroller}
          className="lbch-scroll"
          data-scrollable={scrollable}
          role="group"
          tabIndex={0}
          aria-label={`${title}, bar chart of ${shown.length} models${hasIntervals ? " with 95% task-bootstrap confidence intervals" : ""}. Mean success rates also appear in the table below.`}
        >
          <div
            className="lbch-plot"
            style={{
              // Framed, a group of bars is one MODELS_IN_FRAME-th of the frame less its axis; unframed, the groups share the frame.
              width: framed ? `calc(${RATE_AXIS_WIDTH}px + (100% - ${RATE_AXIS_WIDTH}px) * ${places.length} / ${MODELS_IN_FRAME})` : undefined,
              minWidth: places.length * GROUP_MIN_WIDTH + RATE_AXIS_WIDTH,
            }}
          >
            <ResponsiveContainer width="100%" height="100%">
              {/* No margin on the right: MODELS_IN_FRAME groups fill the frame exactly, and the next one starts at its edge. */}
              <BarChart data={places} margin={{ ...PLOT_MARGIN, right: 0, left: 0 }} barCategoryGap="20%" barGap={2}>
                <CartesianGrid vertical={false} stroke="var(--mv-line)" />
                <XAxis
                  dataKey="name"
                  tick={<ModelTick models={tickModels} onSelect={onSelectModel} lineLimit={lineLimit} />}
                  tickLine={false}
                  stroke="var(--mv-line-strong)"
                  interval={0}
                  height={namesHeight}
                />
                <YAxis
                  domain={[0, 100]}
                  allowDataOverflow
                  ticks={RATE_TICKS}
                  unit="%"
                  width={RATE_AXIS_WIDTH}
                  tick={{ fontSize: 12, fill: "var(--mv-ink-3)" }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--mv-tint)", fillOpacity: 0.7 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const datum = payload[0].payload as Datum;
                    if (isEmptyPlace(datum.name)) return null;
                    const hasCi = series.some((column) => intervalFor(datum, column.key));
                    const hasSd = series.some((column) => datum[`${column.key}:sd`] !== undefined);
                    return (
                      // One line per bar: rate and interval, in columns under a single heading, so the tooltip needs no scrolling.
                      <div className="lbch-tip" tabIndex={0} aria-label={`Results for ${datum.name}`}>
                        <p className="lbch-tip-head">
                          <span className="lbch-tip-name">{datum.name}</span>
                          {hasCi && <span className="lbch-tip-col">95% CI</span>}
                          {hasSd && <span className="lbch-tip-col">SD ({runCount} runs)</span>}
                        </p>
                        {series.map((column) => {
                          if (datum[column.key] === undefined) return null;
                          const interval = intervalFor(datum, column.key);
                          const harness = datum[`${column.key}:h`] as string | undefined;
                          return <p key={column.key} className="lbch-tip-series lbch-tip-row">
                            <span className="lbch-swatch" style={{ background: colorOf(axis, column.key) }} aria-hidden />
                            <span className="lbch-tip-label">{column.name}{harness && <span className="lbch-tip-harness"> {harness}</span>}</span>
                            <b>{datum[`${column.key}:label`] as string}%</b>
                            {hasCi && <span className="lbch-tip-col">{interval ? `${formatPoints(interval[0])}–${formatPoints(interval[1])}` : ""}</span>}
                            {hasSd && <span className="lbch-tip-col">{(datum[`${column.key}:sd`] as string | undefined) ?? ""}</span>}
                          </p>;
                        })}
                      </div>
                    );
                  }}
                />
                {series.map((column) => {
                  const full = !single || column.key === selectedKey;
                  const columnData = data.filter((datum) => typeof datum[column.key] === "number");
                  const hasColumnIntervals = columnData.some((datum) => intervalFor(datum, column.key));
                  return (
                    <Bar
                      key={column.key}
                      dataKey={column.key}
                      name={column.name}
                      fill={colorOf(axis, column.key)}
                      fillOpacity={full ? 0.92 : 0.36}
                      radius={[3, 3, 0, 0]}
                      isAnimationActive={false}
                      // A real 0% still draws a hairline; a column with no result draws nothing.
                      minPointSize={2}
                    >
                      {hasColumnIntervals && <ErrorBar
                        className="lbch-error-bar"
                        data-ci-series={column.key}
                        dataKey={`${column.key}:error`}
                        width={2}
                        stroke="var(--mv-ink)"
                        strokeWidth={1.1}
                        strokeOpacity={full ? 0.8 : 0.28}
                        isAnimationActive={false}
                        pointerEvents="none"
                      />}
                      {single && column.key === selectedKey && (
                        <LabelList
                          dataKey={column.key}
                          content={<RateLabel data={columnData} columnKey={column.key} />}
                        />
                      )}
                    </Bar>
                  );
                })}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        </div>
      )}
      {/* The line keeps its place when it is empty, so the card keeps its height when the result set changes. */}
      <p className="lbch-scroll-hint" data-chart-scroll-hint={scrollable ? "" : undefined} aria-hidden={!scrollable}>
        {scrollable ? `Scroll sideways to see all ${shown.length} models.` : "\u00a0"}
      </p>
    </div>
  );
}
