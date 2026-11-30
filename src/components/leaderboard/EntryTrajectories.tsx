import type { MouseEvent } from "react";
import { RESULT_EXPLORER_URL } from "@/components/site/SiteChrome";
import { useRunIndex } from "@/lib/runs";

/**
 * The line of an entry's run details that says where its trajectories can be seen.
 *
 * The runs of the baselines are part of the site, and when the site is built,
 * scripts/export_submission_runs.py adds the runs of a submitted entry to the
 * run viewer. Such an entry has a column in the result explorer, and every
 * cell of it opens that run in the "Trajectories" tab of its task: the line
 * links to the result explorer. A submitted entry whose archive could not be
 * converted at that time is not in the viewer: the line then links to the
 * archive, which lies beside the entry's score file in the site's repository.
 * An entry with neither has no line.
 *
 * The run index is the one the explorers read, requested once per visit.
 */
export function EntryTrajectories({ entryId, archiveUrl }: { entryId: string; archiveUrl?: string }) {
  const index = useRunIndex();
  const stay = (event: MouseEvent) => event.stopPropagation();
  // Nothing is shown while the index is on its way: either link would be a guess.
  const loading = index.status === "loading";
  const inViewer = index.status === "loaded" && index.value.models.some((model) => model.id === entryId);
  if (!loading && !inViewer && !archiveUrl) return null;
  return (
    <div data-lb-run-line="trajectories">
      <dt>Trajectories</dt>
      <dd>
        {loading ? (
          <span aria-busy="true" data-lb-trajectories="loading" />
        ) : inViewer ? (
          <a href={RESULT_EXPLORER_URL} data-lb-trajectories="explorer" onClick={stay}>
            Browse in the result explorer
          </a>
        ) : (
          <a href={archiveUrl} rel="noreferrer" data-lb-trajectories="archive" onClick={stay}>
            Download the archive
          </a>
        )}
      </dd>
    </div>
  );
}
