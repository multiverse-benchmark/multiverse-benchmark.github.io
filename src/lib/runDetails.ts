/**
 * The run details of a leaderboard entry as the lines the page shows on
 * request: the settings a run was made under that can affect its result.
 *
 * The cases of an entry need not share the settings of the action model: some
 * can have been run again under other settings, for example with a larger
 * context window. A line then gives each value with its number of tasks.
 */
import type { ModelSettings, RunDetails } from '../types/platform';

export interface RunDetailLine { key: string; label: string; values: string[] }

/** How the page names the provider the requests of a run went to. Another provider is shown as recorded. */
const PROVIDER: Record<string, string> = {
  google: 'Google',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
};
const NOT_RECORDED = 'not recorded';

const tokens = (count: number): string => `${count.toLocaleString('en-US')} tokens`;
const tasksText = (count: number): string => `${count} ${count === 1 ? 'task' : 'tasks'}`;

/** The name the requests were sent under. */
const modelText = (settings: ModelSettings): string => settings.name ?? NOT_RECORDED;

/**
 * Who answered the requests: the API of a provider, the provider that
 * OpenRouter was pinned to, or the submitter's own vLLM server with its
 * version. A client library between the run and the provider is named too.
 */
function providerText(settings: ModelSettings): string {
  if (!settings.provider) return NOT_RECORDED;
  const parts = [
    settings.provider === 'vllm'
      ? `self-hosted with vLLM${settings.vllm_version ? ` ${settings.vllm_version}` : ''}`
      : PROVIDER[settings.provider] ?? settings.provider,
    settings.openrouter_provider_pin?.length ? `served by ${settings.openrouter_provider_pin.join(', ')}` : '',
    settings.transport === 'litellm' ? 'requests sent with LiteLLM' : '',
  ];
  return parts.filter(Boolean).join(', ');
}

/** The precision the model ran at: what a self-hosted server was started with, or the precisions an OpenRouter route was pinned to. */
function quantizationText(settings: ModelSettings): string {
  const parts = [settings.quantization, settings.openrouter_quantization_pin?.join(', '), settings.dtype ? `dtype ${settings.dtype}` : ''];
  return parts.filter(Boolean).join(', ') || NOT_RECORDED;
}

const filesText = (settings: ModelSettings): string =>
  (settings.repository ? `${settings.repository}${settings.revision ? ` at ${settings.revision.slice(0, 12)}` : ''}` : NOT_RECORDED);
const recorded = (value: string | undefined): string => value ?? NOT_RECORDED;
/** Whether any case of the run recorded the setting: a line for a setting no case recorded is left out. */
const anyRecorded = (details: RunDetails, has: (settings: ModelSettings) => unknown): boolean =>
  details.modelSettings.some(group => Boolean(has(group.settings)));

function windowText(settings: ModelSettings): string {
  if (settings.context_window == null) return NOT_RECORDED;
  return tokens(settings.context_window) + (settings.max_input_tokens != null ? ` (input limit ${tokens(settings.max_input_tokens)})` : '');
}

const outputText = (settings: ModelSettings): string =>
  (settings.max_tokens == null ? NOT_RECORDED : `${tokens(settings.max_tokens)} per model call`);

/** A model that takes no sampling parameters runs at its provider's default. */
function temperatureText(settings: ModelSettings): string {
  if (settings.supports_sampling === false) return 'provider default (no sampling parameters are sent)';
  const value = settings.default_temperature;
  if (value == null) return NOT_RECORDED;
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}

/** The reasoning effort a settings record names, in lower case ("high"); empty where it names none. */
const effortOf = (settings: ModelSettings): string => (settings.thinking_level ? settings.thinking_level.toLowerCase() : '');

/**
 * The reasoning effort of an entry, for beside the name of its model: the
 * effort of its most frequent settings record ("high"), "no reasoning" where
 * that record says reasoning is off, and nothing where it names no effort or
 * the entry has no run details.
 */
export function effortLabel(details: RunDetails | undefined): string | null {
  const settings = details?.modelSettings[0]?.settings;
  if (!settings) return null;
  if (settings.supports_thinking === false) return 'no reasoning';
  return effortOf(settings) || null;
}

function reasoningText(settings: ModelSettings): string {
  if (settings.supports_thinking === false) return 'off';
  const parts = [
    effortOf(settings),
    settings.thinking_budget_tokens != null ? `budget of ${tokens(settings.thinking_budget_tokens)}` : '',
    settings.thinking_contract === 'adaptive' ? 'adaptive' : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : settings.supports_thinking ? 'on' : NOT_RECORDED;
}

/** The settings that no two records hold with different values, each with the value the records that hold it give. */
function agreedSettings(details: RunDetails): ModelSettings {
  const agreed: Record<string, unknown> = {};
  const differing = new Set<string>();
  for (const group of details.modelSettings) {
    for (const [key, value] of Object.entries(group.settings)) {
      if (key in agreed && JSON.stringify(agreed[key]) !== JSON.stringify(value)) differing.add(key);
      else agreed[key] = value;
    }
  }
  differing.forEach(key => delete agreed[key]);
  return agreed as ModelSettings;
}

/**
 * One value where every case ran under the same setting; otherwise each value with its number of tasks.
 * A record that lacks a setting the other records agree on is read with it: such a record differs in
 * what it holds (an earlier invocation did not record the details of the server), not in how its tasks ran.
 */
function spread(details: RunDetails, read: (settings: ModelSettings) => string): string[] {
  const agreed = agreedSettings(details);
  const texts = details.modelSettings.map(group => read({ ...agreed, ...group.settings }));
  if (new Set(texts).size <= 1) return texts.slice(0, 1);
  const tasks = new Map<string, number>();
  details.modelSettings.forEach((group, at) => tasks.set(texts[at], (tasks.get(texts[at]) ?? 0) + group.tasks));
  return [...tasks].map(([text, count]) => `${text} (${tasksText(count)})`);
}

/** The day the public history of the code repository begins. */
export const CODE_COMMITS_SINCE = '2026-11-30';

/** The message that carried the developer instructions in the runs of the leaderboard's baselines. */
export const DEFAULT_INSTRUCTION_PLACEMENT = 'system';

/** Two settings records disagree when a setting that both recorded has different values. */
const disagree = (one: ModelSettings, other: ModelSettings): boolean =>
  (Object.keys(one) as (keyof ModelSettings)[]).some(
    key => other[key] !== undefined && JSON.stringify(one[key]) !== JSON.stringify(other[key]),
  );

/** The developer instructions were carried by another message than the default one. */
const nonDefaultPlacement = (details: RunDetails): boolean =>
  Boolean(details.instructionPlacement) && details.instructionPlacement !== DEFAULT_INSTRUCTION_PLACEMENT;

/**
 * What a reader should know before comparing the entry with the others: tasks
 * that were run again after they had a scored result, a run setting that is
 * not at its default (the message that carried the developer instructions),
 * and tasks that ran under other settings of the model than the rest of the
 * entry (for example with a larger context window). Empty for a run under the
 * defaults. A setting off its default gets one general sentence here, and its
 * line of the run details names the default. The limit on one model request
 * is a line of the run details and raises no warning: a slow self-hosted
 * model needs a longer one.
 *
 * A reason that a note of the maintainers accounts for (`explained`) is left
 * out: the maintainers have examined it, and the run details show their note.
 */
export function runWarnings(details: RunDetails): string[] {
  const warnings: string[] = [];
  const explained = new Set(details.explained ?? []);
  const rerun = details.rerunTasks ?? 0;
  if (rerun > 0 && !explained.has('rerun_after_score')) warnings.push(`${tasksText(rerun)} ${rerun === 1 ? 'was' : 'were'} run again after a scored result.`);
  // One sentence for any run setting that is not at its default; the line of that setting names the default.
  if (nonDefaultPlacement(details) && !explained.has('developer_instruction_placement')) warnings.push('The tasks ran under a different setting than the default.');
  // The settings records are listed with the most frequent first. The tasks of a record that
  // disagrees with it on a setting ran under different settings; a record that only holds
  // more or fewer settings (a detail of the server that an earlier invocation did not record) did not.
  const [most, ...others] = details.modelSettings;
  const differing = others.filter(group => disagree(group.settings, most.settings)).reduce((sum, group) => sum + group.tasks, 0);
  if (differing > 0 && !explained.has('action_model_behavior')) {
    warnings.push(`${tasksText(differing)} ran under different model settings than the other ${details.tasks - differing}; each value below has its number of tasks.`);
  }
  return warnings;
}

export function runDetailLines(details: RunDetails): RunDetailLine[] {
  const lines: RunDetailLine[] = [
    { key: 'model', label: 'Model', values: spread(details, modelText) },
    { key: 'provider', label: 'Provider', values: spread(details, providerText) },
    // The window the entry stands for where a note of the maintainers states it; the note says how the tasks ran.
    { key: 'context', label: 'Context window', values: details.statedContextWindow != null ? [tokens(details.statedContextWindow)] : spread(details, windowText) },
    { key: 'output', label: 'Output limit', values: spread(details, outputText) },
    { key: 'temperature', label: 'Temperature', values: spread(details, temperatureText) },
    { key: 'reasoning', label: 'Reasoning effort', values: spread(details, reasoningText) },
  ];
  // Shown where a run recorded them: the precision of the model, and for a self-hosted model its files and parsers.
  if (anyRecorded(details, settings => settings.quantization || settings.dtype || settings.openrouter_quantization_pin?.length)) {
    lines.push({ key: 'quantization', label: 'Quantization', values: spread(details, quantizationText) });
  }
  if (anyRecorded(details, settings => settings.tool_call_parser)) {
    lines.push({ key: 'tool-parser', label: 'Tool-call parser', values: spread(details, settings => recorded(settings.tool_call_parser)) });
  }
  if (anyRecorded(details, settings => settings.reasoning_parser)) {
    lines.push({ key: 'reasoning-parser', label: 'Reasoning parser', values: spread(details, settings => recorded(settings.reasoning_parser)) });
  }
  if (anyRecorded(details, settings => settings.repository)) {
    lines.push({ key: 'files', label: 'Model files', values: spread(details, filesText) });
  }
  if (details.modelCallLimit != null) lines.push({ key: 'calls', label: 'Model calls', values: [`at most ${details.modelCallLimit} per task`] });
  if (details.requestLimitsSeconds?.length) {
    lines.push({ key: 'request', label: 'Limit on one model request', values: details.requestLimitsSeconds.map(seconds => `${seconds} s`) });
  }
  if (details.instructionPlacement) {
    const note = nonDefaultPlacement(details) ? ` (default: the ${DEFAULT_INSTRUCTION_PLACEMENT} message)` : '';
    lines.push({ key: 'instructions', label: 'Developer instructions', values: [`in the ${details.instructionPlacement} message${note}`] });
  }
  if (details.rerunTasks != null && details.retriedTasks != null) {
    lines.push({
      key: 'attempts',
      label: 'Tasks run again',
      // Where a note of the maintainers accounts for the tasks run again after a result, the note states them.
      values: [
        ...(details.explained?.includes('rerun_after_score') ? [] : [`${details.rerunTasks} after a scored result`]),
        `${details.retriedTasks} after an infrastructure failure`,
      ],
    });
  }
  if (details.completedOn) lines.push({ key: 'evaluated', label: 'Evaluated', values: [details.completedOn] });
  // The commits of the benchmark's code that the cases of a submitted entry ran from, by their short hashes.
  // Shown for a run evaluated since the public history of the code repository began: a commit of an earlier run is not in it.
  if (details.codeCommits?.length && (details.completedOn ?? '') >= CODE_COMMITS_SINCE) {
    lines.push({ key: 'code', label: details.codeCommits.length === 1 ? 'Code commit' : 'Code commits', values: details.codeCommits.map(commit => commit.slice(0, 10)) });
  }
  return lines;
}
