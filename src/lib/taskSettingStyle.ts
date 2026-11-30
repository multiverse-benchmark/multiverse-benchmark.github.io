import type { TaskSettingFilter } from "@/types/platform";

/**
 * One colour per task setting, for the bars of the leaderboard chart. The
 * colours are the chart's own (--lbch-* in src/components/leaderboard/leaderboard.css,
 * with a step for each theme): Average takes the page's accent blue, and
 * neighbouring bars stay distinct, also for colour-blind readers.
 */
export const SETTING_COLORS: Record<TaskSettingFilter, string> = {
  all: "var(--lbch-blue)",
  "single-turn": "var(--lbch-teal)",
  "instruction-following": "var(--lbch-violet)",
  "multi-turn": "var(--lbch-pink)",
  "multi-turn-instruction-following": "var(--lbch-sky)",
};

/**
 * One colour per harness, for the chart that compares harnesses. The bare
 * harness, the reference the others are read against, is neutral; the four
 * end-user harnesses take the chart's colours.
 */
export const HARNESS_COLORS: Record<string, string> = {
  none: "var(--lbch-gray)",
  hermes: "var(--lbch-violet)",
  opencode: "var(--lbch-pink)",
  openhands: "var(--lbch-blue)",
  openclaw: "var(--lbch-teal)",
};

/** Short names of the harnesses, for the tag beside a number in the "Best harness" view. */
export const HARNESS_ABBR: Record<string, string> = {
  none: "B",
  hermes: "H",
  opencode: "OC",
  openhands: "OH",
  openclaw: "OCl",
};
