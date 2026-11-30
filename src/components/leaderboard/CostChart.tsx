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
 * Cost against success rate for the baselines of a v1.1.0 result set: one point
 * per model under the bare harness. The cost is that of the evaluated model's
 * tokens on the 400 tasks at list prices, with prompt caching; a self-hosted
 * model's cost is the GPU time of its run. The names, the model groups and the
 * rates come from the board, the costs from src/data/cost.v1.1.0.json. A
 * point's label is the name with the reasoning effort; the exact cost is shown
 * when the point is hovered.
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
interface GpuCost { id: string; effort: string; cost: number; gpus: { gpu: string; hours: number; rate: number }[] }

interface Point {
  id: string;
  label: string;
  cost: number;
  rate: number;
  open: boolean;
  api?: ApiCost;
  gpu?: GpuCost;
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
    qwen3_8_27b: ["start", 24],
  },
  test: {
    claude_fable_5_1: ["end", -10],
    gpt_6_1_sol: ["end", 0],
    glm_5_3: ["end", 0],
  },
};

const PRICES_ON = "29 November 2026";
const X_TICKS = [10, 20, 50, 100, 200, 500, 1000, 2000];
const dollars = (value: number, digits = 0) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const hours = (value: number) => `${value.toFixed(1)} h`;

function PointMark({ cx = 0, cy = 0, payload, place }: { cx?: number; cy?: number; payload?: Point; place: Record<string, [anchor: "start" | "end", dy: number]> }) {
  if (!payload) return null;
  const [anchor, dy] = place[payload.id] ?? (["start", 0] as const);
  const color = payload.open ? "var(--mv-open)" : "var(--mv-closed)";
  return (
    <g className="cost-point" data-cost-point={payload.id}>
      {payload.gpu ? (
        <rect x={cx - 5.5} y={cy - 5.5} width={11} height={11} transform={`rotate(45 ${cx} ${cy})`} fill={color} stroke="var(--mv-card)" strokeWidth={2} />
      ) : (
        <circle cx={cx} cy={cy} r={6.5} fill={color} stroke="var(--mv-card)" strokeWidth={2} />
      )}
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
      {point.api && <>
        <p>Cost: <b>{dollars(point.api.cost)}</b> with prompt caching ({dollars(point.api.costNoCache)} without)</p>
        {/* The date of the prices and the meaning of the asterisk are in the notes under the chart. */}
        <p className="lbch-tip-n">Cache reads {point.api.caching === "recorded" ? "recorded" : "estimated"} as {Math.round(point.api.cacheShare * 100)}% of the input</p>
        {point.api.detail && <p className="lbch-tip-n">{point.api.detail}</p>}
      </>}
      {point.gpu && <>
        <p>Cost: <b>{dollars(point.gpu.cost, 2)}</b> of RunPod GPU time</p>
        {point.gpu.gpus.map((gpu) => (
          <p key={gpu.gpu} className="lbch-tip-n">{hours(gpu.hours)} on {gpu.gpu} at {dollars(gpu.rate, 2)}/h</p>
        ))}
      </>}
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
  const pointOf = (cost: ApiCost | GpuCost, kind: "api" | "gpu"): Point[] => {
    const entry = entries.get(cost.id);
    if (!entry) return [];
    const star = kind === "api" && (cost as ApiCost).price ? "*" : "";
    return [{
      id: cost.id,
      label: `${entry.name} (${cost.effort})${star}`,
      cost: cost.cost,
      rate: entry.successRate * 100,
      open: entry.isOpenWeights,
      ...(kind === "api" ? { api: cost as ApiCost } : { gpu: cost as GpuCost }),
    }];
  };
  const points = [...costs.models.flatMap((cost) => pointOf(cost, "api")), ...costs.selfHosted.flatMap((cost) => pointOf(cost as GpuCost, "gpu"))];
  if (points.length === 0) return null;
  const rates = points.map((point) => point.rate);
  const low = Math.floor((Math.min(...rates) - 3) / 5) * 5;
  const high = Math.ceil((Math.max(...rates) + 3) / 5) * 5;
  const yTicks = Array.from({ length: (high - low) / 5 + 1 }, (_, at) => low + at * 5);
  const selfHosted = points.some((point) => point.gpu);
  const special = points.some((point) => point.api?.price);
  const place = PLACE[set];

  return (
    <section className="lbch mv-card cost-chart" data-cost-chart={set} aria-labelledby={titleId}>
      <div className="lbch-head">
        <h3 className="lbch-title" id={titleId}>Cost vs. success rate (bare harness)</h3>
        {/* Two keys: the colour is the model group, the shape how the model was run, and so what its cost is. */}
        <ul className="lbch-legend" aria-label="Legend">
          <li><span className="lbch-swatch cost-swatch" style={{ background: "var(--mv-closed)" }} aria-hidden /><b>Proprietary</b></li>
          <li><span className="lbch-swatch cost-swatch" style={{ background: "var(--mv-open)" }} aria-hidden /><b>Open-weight</b></li>
          <li className="cost-legend-run"><span className="lbch-swatch cost-swatch" style={{ background: "var(--mv-ink-3)" }} aria-hidden /><b>API</b><span>token prices</span></li>
          {selfHosted && <li><span className="cost-swatch-diamond" style={{ background: "var(--mv-ink-3)" }} aria-hidden /><b>Self-hosted</b><span>GPU time</span></li>}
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
                label={{ value: `Cost of the evaluated model on the 400 ${set} tasks (log scale)`, position: "insideBottom", offset: 0, fontSize: 12, fill: "var(--mv-ink-2)" }}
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
      <p className="cost-note">The plot shows only the models that the MultiVerse maintainers evaluated.</p>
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
                <td>{point.gpu ? dollars(point.cost, 2) : dollars(point.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default CostChart;
