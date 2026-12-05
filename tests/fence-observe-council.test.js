'use strict';
/**
 * The council-run readers and writers that go through a pointer's run dir obey the resolver's rule
 * (src/utils/fence-resolver.js: read its contract), observed on a REAL tree with every filesystem call
 * watched (tests/helpers/hostile-tree.js :: defineFenceObservation, tests/helpers/fs-decoy-spy.js):
 * a link on the way to the sessions dir or the run dir is followed only to a local target and only
 * through the physical path returned; no link below them is followed; nothing is written through one.
 *
 * Entry points (each found by an uncapped grep of the readers of a council pointer on 01cdca74): the CLI
 * `status` and `abort` of a council run and the MCP `amicus_status` / `amicus_abort` that share them
 * (mcp-council-awareness.js :: buildCouncilStatusPayload, abortCouncilRun). abort writes: run.json and
 * the stage's wave and leg markers. The planted run is `running` with NO pid and no spawn.pid, so abort
 * signals nothing. Planted way-link decoys are judged as network paths through the text gate only
 * (hostile-tree.js :: markRemote): no network-shaped string reaches a real filesystem call here.
 */
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { defineFenceObservation, relativeLinks, seedProject, markRemote, capture } = require('./helpers/hostile-tree');
const { installDecoySpy, removeTree } = require('./helpers/fs-decoy-spy');

const src = (m) => require(path.join('..', 'src', m));
const COUNCIL = ['run dir', '.claude', 'sessions dir', 'run .claude', 'run sessions dir', 'run wave w1', 'run leg l1', 'run.json'];
/**
 * How each planted row ends (measured; 'completed' rows degrade without naming the entry: listed as a
 * concern in the fix-wave B report). The pointer sits in the sessions dir: a refused sessions dir is a
 * thrown refusal; a refused run dir or entry below it is reported in the result.
 */
// run.json as a file link (rows that run only where file links can be made: POSIX, and Windows with the privilege)
// is a link in the run dir's own listing: the run dir is refused and that is reported, as for 'run dir'.
const STATUS = { '.claude': 'refused', 'sessions dir': 'refused', 'run dir': 'reported', 'run .claude': 'reported', 'run leg l1': 'reported',
  'run.json': 'reported' };
const ABORT = { '.claude': 'refused', 'sessions dir': 'refused', 'run dir': 'reported', 'run .claude': 'reported',
  'run sessions dir': 'reported', 'run wave w1': 'reported', 'run leg l1': 'reported', 'run.json': 'reported' };
// MCP amicus_abort names a refused sub-wave or leg in `refused` as the CLI's abort does (mcp-agent-text.js :: refusedField).
const MCP_ABORT = ABORT;

defineFenceObservation('observe-council-', [
  ['CLI status <council> --json', COUNCIL, (p) => src('cli-handlers-status').handleStatus({ _: ['status', 'r1'], cwd: p, json: true }), STATUS],
  ['CLI abort <council>', COUNCIL, (p) => src('cli-handlers-abort').handleAbort({ _: ['abort', 'r1'], cwd: p }), ABORT],
  ['MCP amicus_status <council>', COUNCIL, (p) => src('mcp-server').handlers.amicus_status({ taskId: 'r1' }, p), STATUS],
  ['MCP amicus_abort <council>', COUNCIL, (p) => src('mcp-server').handlers.amicus_abort({ taskId: 'r1' }, p), MCP_ABORT],
  ['MCP amicus_list (council rows)', ['run dir', 'run.json'], (p) => src('mcp-council-awareness').listCouncilRuns(p)],
]);

// The N2b shape on a REAL tree: a run dir reached through relative links whose TEXT collapses somewhere
// else than the physical walk reaches. Needs relative symlinks (POSIX CI; Windows only with symlink
// privilege); tests/utils/fence-resolver.test.js pins the same shape on every platform with a model.
const relOnly = relativeLinks ? test : test.skip;
relOnly('a run dir `council-r1 -> sub/../x`, `sub -> a/b`, `x -> <decoy>`: status reads a/x and never the decoy', async () => {
  const fs = require('fs'); const os = require('os');
  const root = tempRoot('observe-n2b-');
  try {
    const { project, runDir } = seedProject(root);
    const decoy = path.join(root, 'decoy-n2b');
    fs.cpSync(runDir, decoy, { recursive: true });
    fs.mkdirSync(path.join(project, 'a', 'b'), { recursive: true });
    fs.cpSync(runDir, path.join(project, 'a', 'x'), { recursive: true });
    fs.rmSync(runDir, { recursive: true, force: true });
    fs.symlinkSync('a/b', path.join(project, 'sub'), 'dir');
    fs.symlinkSync(decoy, path.join(project, 'x'), 'dir');
    fs.symlinkSync('sub/../x', runDir, 'dir');
    markRemote([decoy]);
    const spy = installDecoySpy([decoy]);
    let r;
    try { r = await capture(() => src('cli-handlers-status').handleStatus({ _: ['status', 'r1'], cwd: project, json: true })); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(JSON.parse(r.out)).toMatchObject({ runId: 'r1', status: 'running' });
  } finally { jest.restoreAllMocks(); removeTree(root); }
});
