import { RESULTS, type HarnessId } from './results';
import { effortLabel } from './runDetails';

/**
 * The reasoning effort of an entry of the validation leaderboard, by its model
 * and harness, as the leaderboard shows it after the model's name ("high");
 * null where the entry's run recorded none. The runs that the explorers show
 * are those of the validation set.
 */
export const entryEffort = (modelId: string, harness: string): string | null =>
  effortLabel(RESULTS.validation.runDetailsOf(modelId, harness as HarnessId));
