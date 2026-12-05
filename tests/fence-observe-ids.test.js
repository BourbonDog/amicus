'use strict';
/**
 * Hostile IDS at the entry points (fix wave A's tests/fence-id-hostility.test.js drives ids read from
 * FILES through the council and wave readers; this file drives the ids a user, an MCP client or the
 * Workspace renderer HANDS an entry point, and a hostile `runDir` in a council pointer). For each entry
 * point and id, on a real temp tree with a planted LOCAL junction/symlink `victimlongname` to a LOCAL
 * decoy beside the sessions, and the decoy `outside` that a climb would reach:
 * - no fs call touches the decoy (helpers/fs-decoy-spy.js), and nothing in it changes;
 * - no write, mkdir, rename or delete happens anywhere in the temp tree (a hostile id names no session);
 * - no signal is sent (process.kill is a spy; the planted records carry no pid);
 * - the entry point does not crash (a throw must be a refusal), and what it prints or returns carries no
 *   raw control or bidi character (the id went through the sanitizer, or was not echoed).
 * Network-shaped strings: none. Entry points that launch a model (resume and continue's launching
 * halves, start, fanout) are not driven: their session reads are (`resume: the session read`,
 * `continue: the previous session read`). doctor takes no id: its names come from a listing.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installDecoySpy, snapshot, removeTree } = require('./helpers/fs-decoy-spy');
const { wrapEveryFsFunction } = require('./helpers/fs-touch-spy');
const { capture } = require('./helpers/hostile-tree');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const LINK = 'victimlongname';
const NOW = '2026-12-03T00:00:00.000Z';
const src = (m) => require(path.join('..', 'src', m));
const json = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const WRITE = /^(promises\.)?(writeFile|appendFile|mkdir|mkdtemp|rename|unlink|rm|rmdir|copyFile|cp|symlink|link|truncate|utimes|chmod|createWriteStream)(Sync)?$/;

/** The 8.3 short name Windows gives `p` (a real sibling), or null. */
function shortName(p) {
  if (process.platform !== 'win32') { return null; }
  try {
    const s = require('child_process').execFileSync('cmd', ['/d', '/s', '/c', `for %I in ("${p}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
    return s && s !== p ? path.basename(s) : null;
  } catch { return null; }
}

/** [label, id]; `root` places the absolute ones, `sibling` is a real session dir's 8.3 name (win32). */
function hostileIds(root, sibling) {
  return [
    ['..', '..'], ['../../x', '../../x'], ['a climb to the decoy', '../../../outside'], ['an absolute path to the decoy', path.join(root, 'outside')],
    ['a drive-relative path', 'C:x'], ['x/y', 'x/y'], ['x\\y', 'x\\y'], ['.', '.'], ['empty', ''], ['x.', 'x.'], ['x (trailing space)', 'x '],
    ['the 8.3 form of a real sibling', sibling || 'SESSIO~1'], ['x::$DATA', 'x::$DATA'], ['CON', 'CON'], ['300 characters', 'a'.repeat(300)],
    ['a control character', `x${String.fromCharCode(1)}y`], ['the planted link', LINK],
  ];
}

function seed(root) {
  const project = path.join(root, 'proj');
  const outside = path.join(root, 'outside');
  const sessions = path.join(project, '.claude', 'amicus_sessions');
  const runDir = path.join(project, 'council-r1');
  json(path.join(outside, 'metadata.json'), { taskId: 'o', status: 'running', model: 'm', createdAt: NOW });
  json(path.join(outside, 'run.json'), { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'running', createdAt: NOW, bench: ['a'], stages: [] });
  json(path.join(sessions, 'council-r1.json'), { runId: 'r1', runDir });
  json(path.join(runDir, 'run.json'), { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'complete', createdAt: NOW, bench: ['a'], stages: [] });
  json(path.join(sessions, 'sessionlongname', 'metadata.json'), { taskId: 'sessionlongname', status: 'complete', model: 'm', createdAt: NOW });
  fs.symlinkSync(outside, path.join(sessions, LINK), DIR_LINK);
  return { project, outside, sessions };
}

function ipc(project, channel, ...args) {
  const handlers = {}; const wc = {};
  require('../electron/ipc-workspace').registerWorkspaceHandlers(() => ({ webContents: wc, isDestroyed: () => false, close() {} }),
    { project, nonce: 'n', ipc: { handle: (c, f) => { handlers[c] = f; } }, deps: { openExternal: () => {} } });
  return handlers[channel]({ sender: wc }, ...args);
}
async function watchOnce(project, id) {
  const target = src('cli-handlers-watch').resolveWatchTarget(id, project);
  if (target.kind === 'unknown') { return 'unknown'; }
  const statusFn = async () => ({ content: [{ text: JSON.stringify({ status: 'complete', legs: [] }) }] });
  return src('observe/watch-render').runWatchLoop(target, { json: true }, project, { statusFn, sleep: async () => {}, isTTY: false });
}

/** [class, label, run(project, id)] */
const ENTRY_POINTS = [
  ['CLI', 'status <id> --json', (p, id) => src('cli-handlers-status').handleStatus({ _: ['status', id], cwd: p, json: true })],
  ['CLI', 'abort <id>', (p, id) => src('cli-handlers-abort').handleAbort({ _: ['abort', id], cwd: p })],
  ['CLI', 'read <id>', (p, id) => src('sidecar/read').readSidecar({ taskId: id, project: p })],
  ['CLI', 'watch <id> (resolve + one tick)', (p, id) => watchOnce(p, id)],
  ['CLI', 'pack save --from-run <id>', (p, id) => src('cli-handlers-pack').handlePack({ _: ['pack', 'save', 'observe-pack'], 'from-run': id, cwd: p, json: true, __explicit: new Set(['from-run']) })],
  ['CLI', 'resume: the session read', (p, id) => {
    const dir = src('sidecar/session-utils').SessionPaths.resolveSessionDir(p, id);
    return src('sidecar/resume').loadSessionMetadata(dir);
  }],
  ['CLI', 'continue: the previous session read', (p, id) => src('sidecar/continue').loadPreviousSession(id, p)],
  ['MCP', 'amicus_status', (p, id) => src('mcp-server').handlers.amicus_status({ taskId: id }, p)],
  ['MCP', 'amicus_read', (p, id) => src('mcp-server').handlers.amicus_read({ taskId: id }, p)],
  ['MCP', 'amicus_abort', (p, id) => src('mcp-server').handlers.amicus_abort({ taskId: id }, p)],
  ['IPC', 'workspace:get-run', (p, id) => ipc(p, 'workspace:get-run', id)],
  ['IPC', 'workspace:read-artifact', (p, id) => ipc(p, 'workspace:read-artifact', id, 'run.json')],
  ['IPC', 'workspace:open-report', (p, id) => ipc(p, 'workspace:open-report', id)],
  ['IPC', 'workspace:get-live', (p, id) => ipc(p, 'workspace:get-live', id)],
  ['IPC', 'workspace:abort-run', (p, id) => ipc(p, 'workspace:abort-run', id)],
];
/** Readers of a council pointer whose `runDir` holds the hostile text (a file-derived id of a path). */
const POINTER_READERS = [
  ['pointer runDir', 'CLI status r1 --json', (p) => src('cli-handlers-status').handleStatus({ _: ['status', 'r1'], cwd: p, json: true })],
  ['pointer runDir', 'CLI abort r1', (p) => src('cli-handlers-abort').handleAbort({ _: ['abort', 'r1'], cwd: p })],
  ['pointer runDir', 'CLI list --json', (p) => src('sidecar/read').listSidecars({ project: p, json: true })],
  ['pointer runDir', 'IPC workspace:list-runs', (p) => ipc(p, 'workspace:list-runs')],
  ['pointer runDir', 'IPC workspace:get-run r1', (p) => ipc(p, 'workspace:get-run', 'r1')],
];

let root;
beforeEach(() => { jest.resetModules(); root = tempRoot('ids-'); });
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

const BAD_CHAR = (s) => [...s].some((ch) => { const c = ch.codePointAt(0); return (c < 32 && c !== 10 && c !== 13 && c !== 9) || c === 127 || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069); });

async function observe(run, prepare = () => {}) {
  const t = seed(root);
  const sibling = shortName(path.join(t.sessions, 'sessionlongname'));
  prepare(t, sibling); // before any spy: the test's own writes are not the entry point's
  const before = snapshot(t.outside);
  const kill = jest.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); });
  const writes = [];
  const w = wrapEveryFsFunction((key, label, paths) => {
    if (WRITE.test(label) && paths.some((a) => typeof a === 'string' && path.resolve(a).toLowerCase().startsWith(root.toLowerCase()))) { writes.push(`${label}(${paths[0]})`); }
    return null;
  });
  const spy = installDecoySpy([t.outside]);
  let r;
  try { r = await capture(() => run(t, sibling)); } finally { spy.uninstall(); w.uninstall(); }
  let ret = '';
  try { ret = JSON.stringify(r.ret) || ''; } catch { ret = String(r.ret); }
  const said = `${r.out}\n${r.err}\n${r.threw ? r.threw.message : ''}\n${ret}`;
  return { touches: spy.touches, writes, signals: kill.mock.calls.length, unchanged: JSON.stringify(snapshot(t.outside)) === JSON.stringify(before),
    crashed: r.threw && /^(TypeError|ReferenceError|RangeError|SyntaxError)$/.test(r.threw.name) ? `${r.threw.name}: ${r.threw.message}` : null,
    rawChar: BAD_CHAR(said) };
}
const CLEAN = { touches: [], writes: [], signals: 0, unchanged: true, crashed: null, rawChar: false };

const ROWS = [];
for (const [cls, label, run] of ENTRY_POINTS) { for (const [idLabel] of hostileIds('/r')) { ROWS.push([`${cls} ${label}`, idLabel, run]); } }
describe('a hostile id handed to an entry point touches no decoy, writes nothing, signals nothing, prints no raw character', () => {
  test.each(ROWS)('%s: %s', async (_entry, idLabel, run) => {
    const o = await observe((t, sibling) => run(t.project, new Map(hostileIds(root, sibling)).get(idLabel)));
    expect({ idLabel, ...o }).toEqual({ idLabel, ...CLEAN });
  });
});

const PROWS = [];
for (const [, label, run] of POINTER_READERS) { for (const [idLabel] of hostileIds('/r')) { PROWS.push([label, idLabel, run]); } }
describe('a council pointer whose runDir is hostile text: the same, for every reader of it', () => {
  test.each(PROWS)('%s: %s', async (_entry, idLabel, run) => {
    const o = await observe((t) => run(t.project), (t, sibling) => {
      json(path.join(t.sessions, 'council-r1.json'), { runId: 'r1', runDir: new Map(hostileIds(root, sibling)).get(idLabel) });
    });
    // A runDir spelled as an absolute LOCAL path outside the project is looked AT once (one lstat of the
    // path itself, never through it: tests/council-outside-run-readers.test.js pins that count), then
    // refused by containment. Any other call on the decoy fails the row.
    const looks = o.touches.filter((x) => x === `lstatSync(${path.join(root, 'outside')})`);
    expect({ idLabel, ...o, touches: o.touches.filter((x) => !looks.includes(x)) }).toEqual({ idLabel, ...CLEAN });
    expect(looks.length).toBeLessThanOrEqual(idLabel === 'an absolute path to the decoy' ? 1 : 0);
  });
});

test('control: the observation sees a write and a touch when an entry point does write through the planted link', async () => {
  const o = await observe((t) => { src('utils/session-abort').markAborted(path.join(t.sessions, LINK), 'probe'); });
  expect(o.touches.length).toBeGreaterThan(0);
});
