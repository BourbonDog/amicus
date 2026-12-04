'use strict';
/**
 * The Workspace readers and writers obey the resolver's rule (src/utils/fence-resolver.js: read its
 * contract), observed on a REAL tree with every filesystem call watched
 * (tests/helpers/hostile-tree.js :: defineFenceObservation): the run list, the run detail, an artifact
 * read, the report opener, the live view and abort, through the REAL IPC handlers
 * (electron/ipc-workspace.js) with default deps except openExternal, which is a no-op. The fold
 * (workspace:fold) reads only through getRunDetail and readRunArtifact('chair-output.md'), both rows
 * here; the channel itself is not driven because it awaits its own stdout write.
 *
 * Entry points, found by an uncapped grep on 01cdca74 of fenceRunDir / readPointer / sessionsRootIfSafe
 * callers under src/workspace/ and electron/. abort-run writes run.json and the stage's markers; the
 * planted run carries no pid and no spawn.pid, so nothing is signalled.
 */
const path = require('path');
const { defineFenceObservation } = require('./helpers/hostile-tree');

const src = (m) => require(path.join('..', 'src', m));
/** One Workspace IPC channel through the REAL handlers and default deps (openExternal records only). */
function ipc(project, channel, ...args) {
  const handlers = {}; const wc = {};
  require('../electron/ipc-workspace').registerWorkspaceHandlers(() => ({ webContents: wc, isDestroyed: () => false, close() {} }),
    { project, nonce: 'n', ipc: { handle: (c, f) => { handlers[c] = f; } }, deps: { openExternal: () => {} } });
  return handlers[channel]({ sender: wc }, ...args);
}
const RUN = ['run dir', '.claude', 'sessions dir', 'run.json', 'run.json (a directory link)'];

defineFenceObservation('observe-workspace-', [
  ['Workspace run list (scanCouncilRuns)', RUN, (p) => src('workspace/run-scan').scanCouncilRuns(p)],
  ['Workspace run detail (getRunDetail)', [...RUN, 'review-a.md', 'review-a.md (a directory link)', 'report.html (a directory link)'],
    (p) => src('workspace/run-detail').getRunDetail(p, 'r1')],
  ['Workspace artifact read (readRunArtifact)', [...RUN, 'review-a.md', 'review-a.md (a directory link)'],
    (p) => src('workspace/artifact-guard').readRunArtifact(p, 'r1', 'review-a.md')],
  ['IPC workspace:list-runs', RUN, (p) => ipc(p, 'workspace:list-runs')],
  ['IPC workspace:get-run', RUN, (p) => ipc(p, 'workspace:get-run', 'r1')],
  ['IPC workspace:read-artifact', [...RUN, 'review-a.md'], (p) => ipc(p, 'workspace:read-artifact', 'r1', 'review-a.md')],
  ['IPC workspace:open-report', ['run dir', 'report.html', 'report.html (a directory link)'], (p) => ipc(p, 'workspace:open-report', 'r1')],
  ['IPC workspace:get-live', ['run dir', 'run sessions dir', 'run wave w1', 'run leg l1'], (p) => ipc(p, 'workspace:get-live', 'r1')],
  ['IPC workspace:abort-run', ['run dir', 'run sessions dir', 'run wave w1', 'run leg l1'], (p) => ipc(p, 'workspace:abort-run', 'r1')],
]);
