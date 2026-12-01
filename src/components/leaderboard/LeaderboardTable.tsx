import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { RankedTableBody } from "./leaderboardMotion";
import { ArrowDown, Search, SlidersHorizontal, X } from "lucide-react";
import { AccessBadge, Segmented, type SegmentedOption } from "@/components/paper/shared";
import {
  BEST_HARNESS,
  formatPoints,
  printedRate,
  scoreFor,
  type BoardColumn,
  type ColumnAxis,
  type RankedRow,
} from "@/lib/leaderboardFilters";
import { formatContext, formatParams } from "@/lib/modelSize";
import { effortLabel, runDetailLines, runWarnings } from "@/lib/runDetails";
import { HARNESS_ABBR } from "@/lib/taskSettingStyle";
import { SUBMITTED_ENTRIES_NOTE } from "@/content/paper";
import { WhyNote } from "@/components/results/WhyNote";
import { EntryTrajectories } from "./EntryTrajectories";
import type {
  ContextLengthRange,
  HarnessOption,
  LeaderboardFilters,
  MultiverseModel,
  ParameterRange,
} from "@/types/platform";

/** Which of the two model groups the table lists. */
export type AccessFilter = "all" | "closed" | "open";

const ACCESS_OPTIONS: SegmentedOption<AccessFilter>[] = [
  { value: "all", label: "All models" },
  { value: "closed", label: "Proprietary" },
  { value: "open", label: "Open-weight" },
];

/**
 * Layout by the width of the component, not of the window:
 * wide    the group badge sits beside the model name;
 * medium  the badge moves under the name;
 * narrow  as medium, tighter, with the result columns scrolling under the rank and the model, which stay in view.
 * The widths of the columns for each tier are in leaderboard.css.
 */
type Tier = "wide" | "medium" | "narrow";
const tierFor = (width: number): Tier => (width >= 1000 ? "wide" : width >= 640 ? "medium" : "narrow");

/** True when the table is wider than the region it scrolls in. */
const overflows = (scroller: HTMLElement) => scroller.scrollWidth > scroller.clientWidth + 1;
const overflowsDown = (scroller: HTMLElement) => scroller.scrollHeight > scroller.clientHeight + 1;

interface LeaderboardTableProps {
  /** Every model of the current view in the order of the ranking, before the search. */
  ranked: RankedRow[];
  /** Models on the board before any filter. */
  totalModels: number;
  columns: BoardColumn[];
  /** The column that ranks the models. */
  selectedKey: string;
  onSelectColumn: (key: string) => void;
  axis: ColumnAxis;
  /** What a number of the table is, in one sentence. */
  caption: string;
  /** The key under the table: what each column is. */
  keyItems: { label: string; text: string }[];
  /** Harnesses with results, for the tag beside a number in the "Best harness" view. */
  harnesses: HarnessOption[];
  filters: LeaderboardFilters;
  onFiltersChange: (filters: LeaderboardFilters) => void;
  access: AccessFilter;
  onAccessChange: (access: AccessFilter) => void;
  /** Names the view on show; when it changes, the rows start from the first one again. */
  viewKey: string;
  /** Whether the rows scroll inside a frame of about twelve rows; otherwise every row shows. */
  framed: boolean;
  /** A row to show: the table brings it into view, marks it for a moment and moves the focus to its name. A new `nonce` asks again. */
  reveal?: { key: string; nonce: number } | null;
  onSelectModel?: (run: MultiverseModel) => void;
}

const matchesSearch = (model: MultiverseModel, search: string): boolean =>
  !search || model.name.toLowerCase().includes(search) || model.provider.toLowerCase().includes(search);

/**
 * The ranked table. Its columns are either the task settings (for one
 * harness) or the harnesses (for one task setting); the selected column ranks
 * the models, and a heading selects its column. The gap between the best
 * proprietary and the best open-weight model is marked in place, above the
 * best open-weight row.
 */
export function LeaderboardTable({
  ranked,
  totalModels,
  columns,
  selectedKey,
  onSelectColumn,
  axis,
  caption,
  keyItems,
  harnesses,
  filters,
  onFiltersChange,
  access,
  onAccessChange,
  viewKey,
  framed,
  reveal,
  onSelectModel,
}: LeaderboardTableProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [tier, setTier] = useState<Tier>("wide");
  const [scrollable, setScrollable] = useState(false);
  // Whether the rows are taller than the table's frame, and so scroll inside it.
  const [tall, setTall] = useState(false);
  // The row whose run details are open. One at a time, so the table stays short.
  const [openDetails, setOpenDetails] = useState<string | null>(null);
  const captionId = useId();
  const advancedId = useId();
  const root = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);


  const update = (patch: Partial<LeaderboardFilters>) => onFiltersChange({ ...filters, ...patch });
  const search = filters.search.trim().toLowerCase();
  const advanced = filters.parameters !== "any" || filters.contextLength !== "any";
  const filtered = search !== "" || advanced || access !== "all";
  const clearFilters = () => {
    onFiltersChange({ ...filters, search: "", parameters: "any", contextLength: "any" });
    onAccessChange("all");
  };

  const selected = columns.find((column) => column.key === selectedKey) ?? columns[0];
  const entries = ranked.filter(({ row }) => matchesSearch(row.best, search));

  // A row asked for from outside (a name under the chart's bars) comes into view, inside the
  // table's frame and in the window, with the focus on its name.
  const [marked, setMarked] = useState<string | null>(null);
  const revealNonce = reveal?.nonce;
  useEffect(() => {
    if (!reveal) return;
    const row = [...(root.current?.querySelectorAll<HTMLElement>("[data-lb-row]") ?? [])].find((node) => node.dataset.lbRow === reveal.key);
    if (!row) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    row.querySelector<HTMLElement>("[data-lb-name]")?.focus({ preventScroll: true });
    setMarked(reveal.key);
    // Only a new request runs this: the rows are read as they are at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealNonce]);
  useEffect(() => {
    if (!marked) return;
    const timer = window.setTimeout(() => setMarked(null), 2400);
    return () => window.clearTimeout(timer);
  }, [marked]);

  /** Highest rate in every column among the ranked models: the paper prints the best value of a column in bold. */
  const columnBest: Record<string, number> = {};
  for (const column of columns) {
    const rates = ranked.flatMap(({ row }) => scoreFor(row, column.harness, column.setting)?.results.successRate ?? []);
    if (rates.length > 0) columnBest[column.key] = Math.max(...rates);
  }

  // The gap between the two model groups, by the number that ranks the models. It is marked
  // above the best open-weight row while both groups are listed in full.
  const bestOf = (open: boolean) => ranked.find((entry) => entry.rank !== null && entry.row.best.isOpenWeights === open);
  const bestClosed = bestOf(false);
  const bestOpen = bestOf(true);
  const gapPoints =
    bestClosed && bestOpen && selected
      ? (scoreFor(bestClosed.row, selected.harness, selected.setting)!.results.successRate -
          scoreFor(bestOpen.row, selected.harness, selected.setting)!.results.successRate) *
        100
      : null;
  const markerKey = gapPoints !== null && access === "all" && search === "" ? bestOpen!.row.key : null;
  // The difference is computed from the unrounded rates.
  const gapSize = gapPoints === null ? "" : formatPoints(Math.abs(gapPoints));
  const gapLevel = gapSize === "0.0";

  const usesBest = columns.some((column) => column.harness === BEST_HARNESS);
  // Size and context length are known for some boards only; without them there is nothing more to filter by.
  const sizeKnown = advanced || ranked.some(({ row }) => row.best.parameters > 0 || row.best.contextLength > 0);
  const harnessLabel = (id: string) => harnesses.find((h) => h.id === id)?.label ?? id;
  const harnessAbbr = (id: string) => HARNESS_ABBR[id] ?? harnessLabel(id);

  /* Follow the component's width. Measured before the first paint, so the layout does not flash. */
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => {
      setTier(tierFor(element.getBoundingClientRect().width));
      if (region.current) setScrollable(overflows(region.current));
      if (region.current) setTall(overflowsDown(region.current));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /* The columns change with the view and the tier: check again whether the table scrolls. */
  useLayoutEffect(() => {
    if (region.current) setScrollable(overflows(region.current));
  }, [columns.length, axis, tier]);

  /* The rows change with the filters and with open run details: check again whether they scroll inside the frame. */
  useLayoutEffect(() => {
    if (region.current) setTall(overflowsDown(region.current));
  }, [entries.length, openDetails, columns.length, axis, tier]);

  /* Another view starts from its first row. */
  useLayoutEffect(() => {
    if (region.current) region.current.scrollTop = 0;
  }, [viewKey]);

  /* Where the table scrolls sideways, keep the selected column in view. */
  useLayoutEffect(() => {
    const scroller = region.current;
    if (!scroller || !overflows(scroller)) return;
    const column = scroller.querySelector<HTMLElement>("th[aria-sort]");
    const model = scroller.querySelector<HTMLElement>(".lb-th-model");
    if (!column || !model) return;
    const stickyEdge = model.getBoundingClientRect().right;
    const rightEdge = scroller.getBoundingClientRect().right;
    const rect = column.getBoundingClientRect();
    if (rect.left < stickyEdge) scroller.scrollLeft -= stickyEdge - rect.left;
    else if (rect.right > rightEdge) scroller.scrollLeft += Math.min(rect.right - rightEdge, rect.left - stickyEdge);
  }, [selectedKey, axis, tier]);

  // The rank, the model, the submission date on the board that takes submissions, and the results.
  const columnCount = columns.length + (framed ? 3 : 2);

  const markerRow = (
    <tr key="gap-marker" className="lb-gap-row" data-lb-gap-marker data-best-gap={gapSize}>
      <td colSpan={columnCount}>
        <div className="lb-gap-inner">
          <span className="lb-gap-mark" aria-hidden="true" />
          <span>
            Best open-weight model:{" "}
            {gapLevel ? (
              <>level with the best proprietary model ({bestClosed?.row.best.name})</>
            ) : (
              <>
                <strong>{gapSize} points</strong> {(gapPoints ?? 0) > 0 ? "below" : "above"} the best proprietary model (
                {bestClosed?.row.best.name})
              </>
            )}
          </span>
        </div>
      </td>
    </tr>
  );

  function renderRow({ row, rank }: RankedRow) {
    const model = row.best;
    const ranking = selected ? scoreFor(row, selected.harness, selected.setting) : null;
    // The model card opens on the run behind the number that ranks the model.
    const open = onSelectModel ? () => onSelectModel(ranking?.run ?? model) : undefined;
    // Size and context length are known for some models only, so they follow the developer
    // in the model's own line and take no column. The narrow layout leaves them to the model card.
    const size = model.parameters ? formatParams(model.parameters, model.activeParameters) : "";
    const evaluatedOn = new Set(row.evaluatedOn).size;
    const details = [
      size && `${size}${model.isMoE ? " MoE" : ""}`,
      model.contextLength ? `${formatContext(model.contextLength)} context` : "",
      harnesses.length > 1 && evaluatedOn < harnesses.length ? `${evaluatedOn} of ${harnesses.length} harnesses` : "",
    ].filter(Boolean);
    // The entry behind the number that ranks the model: who ran it and, for a submitted entry, where its trajectories are. Both are part of its run details.
    const shown = ranking?.run ?? model;
    const submission = shown.submission;
    const submitter = shown.submitter;
    // The settings the entry was run under are shown on request, in a row of their own under the model.
    const runDetails = shown.runDetails;
    const detailsOpen = Boolean(runDetails) && openDetails === row.key;
    const detailsId = `${captionId}-details-${row.key.replace(/[^A-Za-z0-9_-]/g, "-")}`;
    const warnings = runDetails ? runWarnings(runDetails) : [];
    // The reasoning effort of the run, shown after the name as many leaderboards do.
    const effort = effortLabel(runDetails);
    // The entry in the run viewer: a submitted entry by its id, a baseline under the bare harness by its model.
    const runEntryId = submission?.id ?? (shown.harnessType ? undefined : shown.modelKey?.split("/")[1]);
    const toggleDetails = (event: { stopPropagation: () => void }) => {
      event.stopPropagation();
      setOpenDetails(detailsOpen ? null : row.key);
    };
    const stay = (event: { stopPropagation: () => void }) => event.stopPropagation();
    const main = (
      <tr
        key={row.key}
        className={`lb-row${open ? " is-link" : ""}`}
        data-lb-row={row.key}
        data-access={model.isOpenWeights ? "open" : "closed"}
        data-rank={rank ?? undefined}
        data-lb-marked={marked === row.key || undefined}
        onClick={open}
      >
        <td className="lb-rank">{rank ?? "–"}</td>
        <th scope="row" className="lb-model">
          <div className="lb-model-inner">
            <div className="lb-model-name">
              {/* A mark before the name where the run differs from the default; the reasons are its tooltip and open with the run details. */}
              {warnings.length > 0 && (
                <button
                  type="button"
                  className="lb-mark lb-mark-warning"
                  title={warnings.join(" ")}
                  aria-label={`Notes on the run of ${model.name}: ${warnings.join(" ")}`}
                  aria-expanded={detailsOpen}
                  aria-controls={detailsId}
                  data-lb-warning={row.key}
                  onClick={toggleDetails}
                >
                  <span aria-hidden="true">⚠️</span>
                </button>
              )}
              {/* The label keeps room for the mark that follows it, so the mark never wraps to a line of its own. */}
              <span className={`lb-model-label${runDetails ? " has-mark" : ""}`}>
                {open ? (
                  <button
                    type="button"
                    className="lb-model-open"
                    data-lb-name
                    title={`Open the results of ${model.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      open();
                    }}
                  >
                    {model.baseName ?? model.name}
                  </button>
                ) : model.modelUrl ? (
                  // The name leads to the page of the model: its developer's page or announcement, or its model card.
                  <a
                    className="lb-model-link"
                    data-lb-name
                    href={model.modelUrl}
                    target="_blank"
                    rel="noreferrer"
                    title={`The page of ${model.name}`}
                    data-lb-model-link={row.key}
                    onClick={stay}
                  >
                    {model.baseName ?? model.name}
                  </a>
                ) : (
                  // Not a control, and still where the focus lands when the row is asked for from the chart.
                  <span data-lb-name tabIndex={-1}>
                    {model.baseName ?? model.name}
                  </span>
                )}
                {effort && (
                  <span className="lb-model-effort" data-lb-effort={effort} title={effort === "no reasoning" ? "Reasoning: off" : `Reasoning effort: ${effort}`}>
                    {" "}
                    ({effort})
                  </span>
                )}
                {/* A method of the submitter's own around the model, after the model's name and effort; it links to its page. */}
                {model.method && (
                  <span className="lb-model-method" data-lb-method>
                    {" w/ "}
                    {model.method.url ? (
                      <a className="lb-model-link" href={model.method.url} target="_blank" rel="noreferrer" title={`The page of ${model.method.name}`} onClick={stay}>
                        {model.method.name}
                      </a>
                    ) : (
                      model.method.name
                    )}
                  </span>
                )}
              </span>
              {runDetails && (
                <button
                  type="button"
                  className="lb-mark lb-mark-details"
                  title="Run details"
                  aria-label={`Run details of ${model.name}`}
                  aria-expanded={detailsOpen}
                  aria-controls={detailsId}
                  data-lb-details-toggle={row.key}
                  onClick={toggleDetails}
                >
                  <span aria-hidden="true">ℹ️</span>
                </button>
              )}
            </div>
            <div className="lb-model-meta">
              <span className="lb-model-dev">
                {model.provider}
                {details.length > 0 && <span className="lb-model-size"> · {details.join(" · ")}</span>}
              </span>
              <span className="lb-model-access">
                <AccessBadge access={model.isOpenWeights ? "open" : "closed"} />
              </span>
            </div>
          </div>
        </th>
        {/* The day the entry's evaluation finished (UTC): when its last case was scored. */}
        {framed && (
          <td className="lb-date" data-lb-date>
            {runDetails?.completedOn || "–"}
          </td>
        )}
        {columns.map((column) => {
          const score = scoreFor(row, column.harness, column.setting);
          const isSelected = column.key === selected?.key;
          if (!score) {
            return (
              <td
                key={column.key}
                className={`lb-cell is-empty${isSelected ? " is-selected" : ""}`}
                data-lb-cell={column.key}
                title="No result"
              >
                <span aria-hidden="true">–</span>
                <span className="mv-visually-hidden">No result</span>
              </td>
            );
          }
          const { results, run } = score;
          const intervalText = results.ci95
            ? `95% task-bootstrap CI: ${formatPoints(results.ci95[0])}–${formatPoints(results.ci95[1])}%`
            : '';
          const best = results.successRate === columnBest[column.key];
          const runHarness = run.harnessType || "none";
          // A harness's own column opens that harness's run.
          const openRun =
            onSelectModel && axis === "harnesses" && !column.summary
              ? (event: { stopPropagation: () => void }) => {
                  event.stopPropagation();
                  onSelectModel(run);
                }
              : undefined;
          return (
            <td
              key={column.key}
              className={`lb-cell${isSelected ? " is-selected" : ""}${best ? " is-best" : ""}`}
              data-lb-cell={column.key}
              data-rate={printedRate(results)}
              data-sd={results.sdText ?? undefined}
              data-ci-low={results.ci95?.[0]}
              data-ci-high={results.ci95?.[1]}
              title={`${Number(results.samples.toFixed(1))} scored tasks${
                results.avgSteps > 0 ? `, ${Number(results.avgSteps.toPrecision(3))} steps on average` : ""
              }${intervalText ? `; ${intervalText}` : ''}`}
              onClick={openRun}
            >
              <span className="lb-value">
                <span className="lb-mean">{printedRate(results)}</span>
                {/* A mean of several runs has a standard deviation across them. */}
                {results.sdText && <span className="lb-sd">±{results.sdText}</span>}
                {intervalText && <span className="mv-visually-hidden">; {intervalText}</span>}
                {/* "Best harness": the harness that gives this value. It can differ from one column to the next. */}
                {column.harness === BEST_HARNESS && (
                  <span className="lb-cell-harness" data-lb-cell-harness={runHarness} title={harnessLabel(runHarness)}>
                    <span aria-hidden="true">{harnessAbbr(runHarness)}</span>
                    <span className="mv-visually-hidden"> under {harnessLabel(runHarness)}</span>
                  </span>
                )}
                {best && <span className="mv-visually-hidden"> (best in column)</span>}
              </span>
              <span className="lb-bar" aria-hidden="true">
                <span className="lb-bar-fill" style={{ width: `${results.successRate * 100}%` }} />
              </span>
              {results.skipped > 0 && (
                <span
                  className="lb-skipped"
                  title="Skipped tasks hit infrastructure limits (timeouts, context length) and are excluded from the success rate"
                >
                  {results.skipped} skipped
                </span>
              )}
            </td>
          );
        })}
      </tr>
    );
    if (!runDetails || !detailsOpen) return [main];
    return [
      main,
      <tr key={`${row.key}:details`} className="lb-details-row" data-lb-details={row.key}>
        <td colSpan={columnCount}>
          <div className="lb-details-inner" id={detailsId}>
            <p className="lb-details-title">
              Run details of {model.name}
              {harnesses.length > 1 && ` under ${harnessLabel(shown.harnessType || "none")}`}
            </p>
            {runDetails.maintainersNote && (
              <p className="lb-run-note" data-lb-run-note>
                <strong>Note from the maintainers:</strong> {runDetails.maintainersNote}
              </p>
            )}
            {warnings.length > 0 && (
              <ul className="lb-run-warnings" data-lb-run-warnings>
                {warnings.map((warning) => (
                  <li key={warning}>
                    <span aria-hidden="true">⚠️</span> {warning}
                  </li>
                ))}
              </ul>
            )}
            <dl className="lb-run">
              {runDetailLines(runDetails).map((line) => (
                <div key={line.key} data-lb-run-line={line.key}>
                  <dt>{line.label}</dt>
                  <dd>
                    {line.values.map((value) => (
                      <span key={value}>{value}</span>
                    ))}
                  </dd>
                </div>
              ))}
              {/* The submitter's own agent around the model, linked to its page where the submission gives one. */}
              {model.method && (
                <div data-lb-run-line="method">
                  <dt>Method</dt>
                  <dd>
                    {model.method.url ? (
                      <a href={model.method.url} target="_blank" rel="noreferrer" onClick={stay}>
                        {model.method.name}
                      </a>
                    ) : (
                      <span>{model.method.name}</span>
                    )}
                  </dd>
                </div>
              )}
              {submitter && (
                <div data-lb-run-line="submitter">
                  <dt>Submitted by</dt>
                  <dd>
                    {/* An entry that came as a pull request links to it: GitHub shows who opened it and when. */}
                    {submission?.pullRequest ? (
                      <a href={submission.pullRequest.url} target="_blank" rel="noreferrer" onClick={stay} title={`Pull request #${submission.pullRequest.number}`}>
                        {submitter}
                      </a>
                    ) : submission?.submitterUrl ? (
                      <a href={submission.submitterUrl} target="_blank" rel="noreferrer" onClick={stay}>
                        {submitter}
                      </a>
                    ) : (
                      <span>{submitter}</span>
                    )}
                  </dd>
                </div>
              )}
              {/* In the result explorer when the entry's runs are in the run viewer, as those of the baselines are;
                  for a submitted entry whose archive could not be converted, the archive. */}
              {runEntryId && <EntryTrajectories entryId={runEntryId} archiveUrl={submission?.trajectories} />}
            </dl>
          </div>
        </td>
      </tr>,
    ];
  }

  return (
    <div
      ref={root}
      className="lb"
      data-lb
      data-axis={axis}
      data-selected={selected?.key}
      data-tier={tier}
      data-scrollable={scrollable}
    >
      <div className="lb-card mv-card">
        <div className="lb-toolbar">
          <Segmented label="Show" options={ACCESS_OPTIONS} value={access} onChange={onAccessChange} />
          <div className="lb-tools">
            <label className="lb-search">
              <Search aria-hidden="true" />
              <span className="mv-visually-hidden">Search models</span>
              <input
                type="search"
                placeholder="Search models"
                value={filters.search}
                onChange={(event) => update({ search: event.target.value })}
              />
            </label>
            {sizeKnown && (
              <button
                type="button"
                className="lb-tool"
                aria-expanded={showAdvanced}
                aria-controls={advancedId}
                data-active={advanced}
                onClick={() => setShowAdvanced(!showAdvanced)}
              >
                <SlidersHorizontal aria-hidden="true" />
                More filters
              </button>
            )}
            {filtered && (
              <button type="button" className="lb-tool lb-tool-clear" onClick={clearFilters}>
                <X aria-hidden="true" />
                Clear
              </button>
            )}
          </div>
        </div>

        {sizeKnown && showAdvanced && (
          <div className="lb-advanced" id={advancedId}>
            <label>
              <span>Parameters</span>
              <select
                value={filters.parameters}
                onChange={(event) => update({ parameters: event.target.value as ParameterRange })}
              >
                <option value="any">Any size</option>
                <option value="small">&lt; 10B</option>
                <option value="medium">10B to 70B</option>
                <option value="large">70B to 200B</option>
                <option value="xlarge">&gt; 200B</option>
              </select>
            </label>
            <label>
              <span>Context length</span>
              <select
                value={filters.contextLength}
                onChange={(event) => update({ contextLength: event.target.value as ContextLengthRange })}
              >
                <option value="any">Any length</option>
                <option value="4k">Up to 4K</option>
                <option value="8k">4K to 8K</option>
                <option value="32k">8K to 32K</option>
                <option value="128k+">128K+</option>
              </select>
            </label>
            <p>Models of unknown size or context length match only “Any”.</p>
          </div>
        )}

        <div className="lb-caption">
          <p id={captionId}>{caption}</p>
          {usesBest && harnesses.length > 1 && (
            <ul className="lb-harness-key" aria-label="Harness abbreviations" data-lb-harness-key>
              {harnesses.map((harness) => (
                <li key={harness.id}>
                  <b>{harnessAbbr(harness.id)}</b> {harness.label}
                </li>
              ))}
            </ul>
          )}
          {scrollable && (
            <p className="lb-scroll-hint" data-lb-scroll-hint>
              Scroll sideways to see all columns.
            </p>
          )}
        </div>

        <div className="lb-frame">
          <div className="lb-scroll" data-framed={framed} ref={region} role="region" aria-label="Leaderboard table" tabIndex={0}>
            <table
              className="lb-table"
              aria-labelledby={captionId}
              data-lb-dates={framed || undefined}
              style={{ "--lb-result-count": columns.length } as CSSProperties}
            >
              <colgroup>
                <col className="lb-col-rank" />
                <col className="lb-col-model" />
                {framed && <col className="lb-col-date" />}
                {columns.map((column) => (
                  <col key={column.key} className="lb-col-result" />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className="lb-th lb-th-rank">
                    <span aria-hidden="true">#</span>
                    <span className="mv-visually-hidden">Rank</span>
                  </th>
                  <th scope="col" className="lb-th lb-th-model">
                    Model
                  </th>
                  {framed && (
                    <th scope="col" className="lb-th lb-th-date" title="The day the evaluation finished (UTC): when its last case was scored">
                      Eval date
                    </th>
                  )}
                  {columns.map((column) => {
                    const isSelected = column.key === selected?.key;
                    return (
                      <th
                        key={column.key}
                        scope="col"
                        className={`lb-th lb-th-result${isSelected ? " is-selected" : ""}${column.summary ? " is-summary" : ""}`}
                        aria-sort={isSelected ? "descending" : undefined}
                      >
                        <button
                          type="button"
                          className="lb-sort"
                          data-lb-sort={column.key}
                          title={`${column.title}. Select to rank the models by this column.`}
                          onClick={() => onSelectColumn(column.key)}
                        >
                          <span>{column.label}</span>
                          <ArrowDown className="lb-sort-arrow" size={13} strokeWidth={2.4} aria-hidden="true" />
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <RankedTableBody scoreKey={JSON.stringify([selected?.setting, selected?.harness])}>
                {entries.length === 0 ? (
                  <tr className="lb-none">
                    <td colSpan={columnCount}>No models match these filters.</td>
                  </tr>
                ) : (
                  entries.flatMap((entry) =>
                    entry.row.key === markerKey ? [markerRow, ...renderRow(entry)] : renderRow(entry),
                  )
                )}
              </RankedTableBody>
            </table>
          </div>
        </div>

        <div className="lb-footer">
          {/*
            Only a framed table counts its models: its rows do not all show at once. A framed
            table is the board that grows with submissions, so the note about submitted entries
            follows the count.
          */}
          {framed && <p className="lb-count" data-lb-count>
            {entries.length === 0
              ? `No matching models (${totalModels} in total)`
              : entries.length < totalModels
                ? `${entries.length} of ${totalModels} models`
                : `${totalModels} models`}
            {tall ? <span data-lb-scroll-down>. Scroll the table to see all of them.</span> : "."}{" "}
            <WhyNote
              label={SUBMITTED_ENTRIES_NOTE.label}
              text={[
                ...SUBMITTED_ENTRIES_NOTE.text,
                <>
                  {SUBMITTED_ENTRIES_NOTE.report.before}{" "}
                  <a href={SUBMITTED_ENTRIES_NOTE.report.url} target="_blank" rel="noreferrer">
                    {SUBMITTED_ENTRIES_NOTE.report.link}
                  </a>
                  {SUBMITTED_ENTRIES_NOTE.report.after}
                </>,
              ]}
            />
          </p>}
          <dl className="lb-key" data-lb-key>
            {keyItems.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}
