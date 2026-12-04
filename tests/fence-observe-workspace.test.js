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
/**
 * How each planted row ends (measured): the Workspace returns its refusals as an error the renderer
 * shows ('reported'); a refused sessions dir leaves the run list empty, and the live view drops what it
 * cannot read ('completed': listed as a concern in the fix-wave B report).
 */
const LISTED = { 'run dir': 'reported', 'run.json': 'reported', 'run.json (a directory link)': 'reported' };
const OPENED = { default: 'reported' };

defineFenceObservation('observe-workspace-', [
  ['Workspace run list (scanCouncilRuns)', RUN, (p) => src('workspace/run-scan').scanCouncilRuns(p), LISTED],
  ['Workspace run detail (getRunDetail)', [...RUN, 'review-a.md', 'review-a.md (a directory link)', 'report.html (a directory link)'],
    (p) => src('workspace/run-detail').getRunDetail(p, 'r1'), OPENED],
  ['Workspace artifact read (readRunArtifact)', [...RUN, 'review-a.md', 'review-a.md (a directory link)'],
    (p) => src('workspace/artifact-guard').readRunArtifact(p, 'r1', 'review-a.md'), OPENED],
  ['IPC workspace:list-runs', RUN, (p) => ipc(p, 'workspace:list-runs'), LISTED],
  ['IPC workspace:get-run', RUN, (p) => ipc(p, 'workspace:get-run', 'r1'), OPENED],
  ['IPC workspace:read-artifact', [...RUN, 'review-a.md'], (p) => ipc(p, 'workspace:read-artifact', 'r1', 'review-a.md'), OPENED],
  ['IPC workspace:open-report', ['run dir', 'report.html', 'report.html (a directory link)'], (p) => ipc(p, 'workspace:open-report', 'r1'), OPENED],
  ['IPC workspace:get-live', ['run dir', 'run sessions dir', 'run wave w1', 'run leg l1'], (p) => ipc(p, 'workspace:get-live', 'r1'), { 'run dir': 'reported', 'run leg l1': 'reported' }],
  ['IPC workspace:abort-run', ['run dir', 'run sessions dir', 'run wave w1', 'run leg l1'], (p) => ipc(p, 'workspace:abort-run', 'r1'), { default: 'reported' }], // amicus_abort's `refused`
]);
