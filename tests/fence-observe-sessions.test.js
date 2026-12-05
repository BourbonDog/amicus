'use strict';
/**
 * The session readers and writers (CLI and MCP), and the remaining readers of a pointer's run dir (watch,
 * list, list --search, pack save --from-run), obey the resolver's rule (src/utils/fence-resolver.js: read
 * its contract), observed on a REAL tree with every filesystem call watched
 * (tests/helpers/hostile-tree.js :: defineFenceObservation): a link on the way to the sessions dir or a
 * run dir is followed only to a local target and only through the physical path returned; no link below
 * them is followed; nothing is written through one.
 *
 * Entry points, found by an uncapped grep on 01cdca74 of getSessionDir / resolveExistingSessionDir /
 * safeSessionDir / sessionsRootIfSafe / readPointer / listPointers callers. Writers here: abort of a wave
 * (its legs' and its own markers). No planted record carries a pid, so nothing is signalled. Way-link
 * decoys are judged as network paths through the text gate only (hostile-tree.js :: markRemote).
 */
const path = require('path');
const { defineFenceObservation } = require('./helpers/hostile-tree');

const src = (m) => require(path.join('..', 'src', m));
/** The watch loop, handed the target the CLI resolves, with one terminal status (no polling, no model). */
async function watchOnce(project, id) {
  const target = src('cli-handlers-watch').resolveWatchTarget(id, project);
  if (target.kind === 'unknown') { return 'unknown'; }
  const statusFn = async () => ({ content: [{ text: JSON.stringify({ status: 'complete', legs: [] }) }] });
  return src('observe/watch-render').runWatchLoop(target, { json: true }, project, { statusFn, sleep: async () => {}, isTTY: false });
}
const mcp = () => src('mcp-server').handlers;
const SESSION = ['.claude', 'sessions dir', 'session s1', 's1 metadata.json'];
const WAVE = ['wave w2', 'leg l2'];
/** A session read by its id: the door refuses, and says why (a thrown refusal the CLI and MCP print). */
const REFUSED = 'refused';
/** A wave: its own dir refused; a refused leg is one row or one skipped leg, and the call completes. */
const WAVE_REFUSED = { 'wave w2': 'refused' };

defineFenceObservation('observe-sessions-', [
  ['CLI status <session> --json', SESSION, (p) => src('cli-handlers-status').handleStatus({ _: ['status', 's1'], cwd: p, json: true }), REFUSED],
  ['CLI status <wave> --json', WAVE, (p) => src('cli-handlers-status').handleStatus({ _: ['status', 'w2'], cwd: p, json: true }), WAVE_REFUSED],
  ['CLI abort <wave>', WAVE, (p) => src('cli-handlers-abort').handleAbort({ _: ['abort', 'w2'], cwd: p }), { ...WAVE_REFUSED, 'leg l2': 'reported' }],
  ['CLI watch <council> (resolve + one tick)', ['run dir', '.claude', 'sessions dir'], (p) => watchOnce(p, 'r1')],
  ['CLI watch <session> (resolve + one tick)', ['session s1', 's1 metadata.json'], (p) => watchOnce(p, 's1')],
  ['CLI list --json', ['.claude', 'sessions dir', 'run dir', 'run.json', 'session s1', 's1 metadata.json', 'wave w2'],
    (p) => src('sidecar/read').listSidecars({ project: p, json: true })],
  ['CLI list --search', ['run dir', 'wave w2'], (p) => src('sidecar/read').listSidecars({ project: p, search: 'briefing' })],
  ['CLI read <session>', SESSION, (p) => src('sidecar/read').readSidecar({ taskId: 's1', project: p }), REFUSED],
  ['CLI pack save --from-run <council>', ['run dir', 'run.json'],
    (p) => src('cli-handlers-pack').handlePack({ _: ['pack', 'save', 'observe-pack'], 'from-run': 'r1', cwd: p, json: true }),
    { 'run dir': 'reported', 'run.json': 'reported' }], // run.json as a file link: the run dir's listing holds a link
  ['MCP amicus_status <session>', SESSION, (p) => mcp().amicus_status({ taskId: 's1' }, p), REFUSED],
  ['MCP amicus_status <wave>', WAVE, (p) => mcp().amicus_status({ taskId: 'w2' }, p), WAVE_REFUSED],
  ['MCP amicus_read <session>', SESSION, (p) => mcp().amicus_read({ taskId: 's1' }, p), REFUSED],
  ['MCP amicus_list', ['.claude', 'sessions dir', 'session s1', 'wave w2', 'run dir'], (p) => mcp().amicus_list({}, p)],
  ['MCP amicus_abort <wave>', WAVE, (p) => mcp().amicus_abort({ taskId: 'w2' }, p), { ...WAVE_REFUSED, 'leg l2': 'reported' }], // `refused`, as the CLI
  // Writers that create: a council run's pointer, and a NEW session dir under a fresh id (what fanout and start do).
  ['writer: a new council pointer (writePointer)', ['.claude', 'sessions dir'],
    (p) => src('council/run-pointer').writePointer(p, 'r9', path.join(p, 'council-r9')), REFUSED],
  ['writer: a NEW session dir', ['.claude', 'sessions dir'], (p) => {
    const fs = require('fs'); const d = src('session-manager').getSessionDir(p, 'n1');
    fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'metadata.json'), '{}');
  }, REFUSED],
]);
