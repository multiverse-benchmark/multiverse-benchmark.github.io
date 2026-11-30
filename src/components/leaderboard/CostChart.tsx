/*
 * Copyright (c) MLCommons and its affiliates.
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useId, type JSX } from "react";
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";
import costData from "@/data/cost.v1.1.0.json";
import type { MultiverseModel } from "@/types/platform";

/*
 * One point per API-priced bare-harness run. Token costs for the 400 tasks
 * come from the cost export. Model names, groups and success rates come
 * from the leaderboard.
 */

type CostSet = keyof typeof costData.sets;
/**
 * cacheShare: the share of the input tokens read from the cache, from 0 to 1, as recorded or as estimated.
 * price and priceUntil: an introductory or promotional price and its last day; detail: a note on the price.
 */
interface ApiCost {
  id: string;
  effort: string;
  cost: number;
  costNoCache: number;
  caching: string;
  cacheShare: number;
  price?: string;
  priceUntil?: string;
  detail?: string;
}
interface Point extends ApiCost {
  label: string;
  rate: number;
  open: boolean;
}

/** Where a label sits beside its point, in pixels: to the right (start) or the left (end), and how far up or down. */
const PLACE: Record<CostSet, Record<string, [anchor: "start" | "end", dy: number]>> = {
  validation: {
    claude_fable_5_1: ["end", -5],
    claude_opus_5_5: ["end", 2],
    gpt_6_1_sol: ["end", 0],
    claude_sonnet_5_5: ["start", -4],
    gemini_3_8_flash_thinking: ["start", 4],
    gemini_3_5_flash_thinking: ["end", -4],
    glm_5_3: ["end", 6],
  },
  test: {
    claude_fable_5_1: ["end", -10],
    gpt_6_1_sol: ["end", 0],
    glm_5_3: ["end", 0],
  },
};

const PRICES_ON = "29 November 2026";
const X_TICKS = [10, 20, 50, 100, 200, 500, 1000, 2000];
const dollars = (value: number) =>
  `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

function PointMark({ cx = 0, cy = 0, payload, place }: { cx?: number; cy?: number; payload?: Point; place: Record<string, [anchor: "start" | "end", dy: number]> }) {
  if (!payload) return null;
  const [anchor, dy] = place[payload.id] ?? (["start", 0] as const);
  const color = payload.open ? "var(--mv-open)" : "var(--mv-closed)";
  return (
    <g className="cost-point" data-cost-point={payload.id}>
      <circle cx={cx} cy={cy} r={6.5} fill={color} stroke="var(--mv-card)" strokeWidth={2} />
      <text x={cx + (anchor === "start" ? 11 : -11)} y={cy + dy} dy="0.35em" textAnchor={anchor} className="cost-label">
        {payload.label}
      </text>
    </g>
  );
}

function CostTip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="lbch-tip cost-tip">
      <p className="lbch-tip-name">{point.label}</p>
      <p>Average success rate: <b>{point.rate.toFixed(1)}%</b></p>
      <p>Cost: <b>{dollars(point.cost)}</b> with prompt caching ({dollars(point.costNoCache)} without)</p>
      <p className="lbch-tip-n">Cache reads {point.caching === "recorded" ? "recorded" : "estimated"} as {Math.round(point.cacheShare * 100)}% of the input</p>
      {point.detail && <p className="lbch-tip-n">{point.detail}</p>}
    </div>
  );
}

interface CostChartProps {
  set: CostSet;
  /** The board of the result set: the names, model groups and rates of its entries. */
  models: MultiverseModel[];
}

export function CostChart({ set, models }: CostChartProps): JSX.Element | null {
  const titleId = useId();
  const costs = costData.sets[set];
  // The bare-harness entry of each model, by the model's id.
  const entries = new Map(models.filter((model) => !model.harnessType).map((model) => [model.modelKey?.split("/").pop() ?? model.name, model]));
  const points = costs.models.flatMap((cost: ApiCost): Point[] => {
    const entry = entries.get(cost.id);
    if (!entry) return [];
    return [{
      ...cost,
      label: `${entry.name} (${cost.effort})${cost.price ? "*" : ""}`,
      rate: entry.successRate * 100,
      open: entry.isOpenWeights,
    }];
  });
  if (points.length === 0) return null;
  const rates = points.map((point) => point.rate);
  const low = Math.floor((Math.min(...rates) - 3) / 5) * 5;
  const high = Math.ceil((Math.max(...rates) + 3) / 5) * 5;
  const yTicks = Array.from({ length: (high - low) / 5 + 1 }, (_, at) => low + at * 5);
  const special = points.some((point) => point.price);
  const place = PLACE[set];

  return (
    <section className="lbch mv-card cost-chart" data-cost-chart={set} aria-labelledby={titleId}>
      <div className="lbch-head">
        <h3 className="lbch-title" id={titleId}>Cost vs. success rate (bare harness)</h3>
        <ul className="lbch-legend" aria-label="Legend">
          <li><span className="lbch-swatch cost-swatch" style={{ background: "var(--mv-closed)" }} aria-hidden /><b>Proprietary</b></li>
          <li><span className="lbch-swatch cost-swatch" style={{ background: "var(--mv-open)" }} aria-hidden /><b>Open-weight</b></li>
        </ul>
      </div>
      <div className="cost-scroll">
        <div className="cost-plot" role="img" aria-label={`Cost against average success rate for ${points.length} models. The values are in the table that follows.`}>
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 12, right: 24, bottom: 8, left: 0 }}>
              <CartesianGrid stroke="var(--mv-line)" />
              <XAxis
                type="number"
                dataKey="cost"
                scale="log"
                domain={[7, 2500]}
                allowDataOverflow
                ticks={X_TICKS}
                tickFormatter={(value: number) => dollars(value)}
                tick={{ fontSize: 12, fill: "var(--mv-ink-3)" }}
                tickLine={false}
                stroke="var(--mv-line-strong)"
                label={{ value: `API cost on the 400 ${set} tasks (log scale)`, position: "insideBottom", offset: 0, fontSize: 12, fill: "var(--mv-ink-2)" }}
                height={40}
              />
              <YAxis
                type="number"
                dataKey="rate"
                domain={[low, high]}
                ticks={yTicks}
                unit="%"
                width={52}
                tick={{ fontSize: 12, fill: "var(--mv-ink-3)" }}
                tickLine={false}
                axisLine={false}
                label={{ value: "Average success rate", angle: -90, position: "insideLeft", offset: 8, dy: 70, fontSize: 12, fill: "var(--mv-ink-2)" }}
              />
              <Tooltip cursor={{ stroke: "var(--mv-line-strong)", strokeDasharray: "3 3" }} content={<CostTip />} isAnimationActive={false} />
              <Scatter data={points} isAnimationActive={false} shape={(props: { cx?: number; cy?: number; payload?: Point }) => <PointMark {...props} place={place} />} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </div>
      {special && <p className="cost-note">* Introductory or promotional price on {PRICES_ON}.</p>}
      <p className="cost-note">
        Prices from the providers&rsquo; pricing pages on {PRICES_ON}:{" "}
        {costData.sources.map((source, at) => (
          <span key={source.provider}>
            {at > 0 && ", "}
            <a className="mv-link" href={source.url} target="_blank" rel="noreferrer">{source.provider}</a>
          </span>
        ))}.
      </p>
      <p className="cost-note">
        The x-axis shows only the cost of running the evaluated model. Running the user simulator and
        verifiers for all 400 tasks adds about $60 with one verifier vote or $115 with three votes.
      </p>
      <p className="cost-note">The plot shows models the MultiVerse maintainers evaluated via API.</p>
      {/* A table ignores the 1px width of the hidden style, so a hidden box holds it: it would widen a phone's page. */}
      <div className="mv-visually-hidden">
        <table>
          <caption>Cost and average success rate of each model on the {set} set</caption>
          <thead><tr><th scope="col">Model</th><th scope="col">Average success rate</th><th scope="col">Cost</th></tr></thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.id}>
                <th scope="row">{point.label}</th>
                <td>{point.rate.toFixed(1)}%</td>
                <td>{dollars(point.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default CostChart;
