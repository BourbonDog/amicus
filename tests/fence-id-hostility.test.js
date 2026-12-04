'use strict';
/**
 * Session ids read from FILES (run.json `stages[].waveId` / `waveIds`, a wave's metadata.json `legs`)
 * reach the session doors (src/session-manager.js :: getSessionDir, getRunSessionDir) from status,
 * abort, the MCP wave branch and the fan-out retry plan. The doors judge the id and the resolver judges
 * every component (src/utils/fence-resolver.js), so no id, however spelled, makes any of them read,
 * write or even look at anything outside the sessions dir it belongs to.
 *
 * Each id below is planted at once as a sub-wave of the running council stage, as a leg of the run's
 * wave w1 and as a leg of the project's waves w2 (complete, with leg l2 in error) and w3 (running). Next to it, in both
 * sessions dirs, sits a planted link `victimlongname` to a LOCAL decoy directory (a junction on
 * Windows) holding a `metadata.json` a writer would mark; on Windows the ids include that link's
 * other spellings (letter case, its real 8.3 short name, a trailing dot, a stream). For every entry
 * point and id: no filesystem call touches the decoy (helpers/fs-decoy-spy.js), nothing in it changes,
 * the entry point does not throw, and the legitimate legs beside the id are still read (the control).
 * Planted records carry no pid, except the MCP wave-status row, whose pid probe goes to a process.kill
 * spy: nothing is signalled.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const cp = require('child_process');
const { installDecoySpy, snapshot } = require('./helpers/fs-decoy-spy');
const { capture } = require('./helpers/hostile-tree');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const LINK = 'victimlongname';
const CTRL = `x${String.fromCharCode(1)}y`;
const src = (m) => require(path.join('..', 'src', m));
const json = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const NOW = '2026-12-03T00:00:00.000Z';

/** The 8.3 short name Windows gives `p`, or null (not Windows, or short names off on this volume). */
function shortName(p) {
  if (process.platform !== 'win32') { return null; }
  try {
    const s = cp.execFileSync('cmd', ['/d', '/s', '/c', `for %I in ("${p}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
    return s && s !== p ? path.basename(s) : null;
  } catch { return null; }
}

/** The ids, [label, id]; `root` places the absolute ones. */
function hostileIds(root) {
  return [
    ['..', '..'], ['../../x', '../../x'], ['a climb to the decoy from a run', '../../../../outside'],
    ['a climb to the decoy from the project', '../../../outside'], ['an absolute path to the decoy', path.join(root, 'outside')],
    ['a climb to the decoy from a run, native separators', path.join('..', '..', '..', '..', 'outside')],
    ['a climb to the decoy from the project, native separators', path.join('..', '..', '..', 'outside')],
    ['a drive-relative path', 'C:x'], ['x/y', 'x/y'], ['x\\y', 'x\\y'], ['.', '.'], ['empty', ''],
    ['x.', 'x.'], ['x (trailing space)', 'x '], ['x~1', 'x~1'], ['x::$DATA', 'x::$DATA'], ['CON', 'CON'],
    ['300 characters', 'a'.repeat(300)], ['a control character', CTRL], ['a number', 7], ['an object', { id: 'l1' }],
    ['the planted link itself', LINK], ['the link in another letter case', LINK.toUpperCase()],
    ['the link with a trailing dot', `${LINK}.`], ['the link with a stream', `${LINK}::$INDEX_ALLOCATION`],
  ];
}

function seed(root, id, { pid } = {}) {
  const project = path.join(root, 'proj');
  const outside = path.join(root, 'outside');
  const runDir = path.join(project, 'council-r1');
  const runSessions = path.join(runDir, '.claude', 'amicus_sessions');
  const sessions = path.join(project, '.claude', 'amicus_sessions');
  json(path.join(outside, 'metadata.json'), { taskId: 'o', type: 'wave', status: 'running', model: 'm', legs: ['l1'], createdAt: NOW });
  json(path.join(outside, 'progress.json'), { usage: { cost: { total: 9 } } });
  json(path.join(sessions, 'council-r1.json'), { runId: 'r1', runDir });
  json(path.join(runDir, 'run.json'), { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'running', createdAt: NOW,
    bench: ['a'], stages: [{ name: 'stage1', status: 'running', project: runDir, waveId: 'w1', waveIds: ['w1', id] }] });
  json(path.join(runSessions, 'w1', 'metadata.json'), { type: 'wave', legs: [id, 'l1'] });
  json(path.join(runSessions, 'l1', 'metadata.json'), { taskId: 'l1', status: 'running', model: 'm', createdAt: NOW });
  json(path.join(runSessions, 'l1', 'progress.json'), { usage: { cost: { total: 0.01 } } });
  json(path.join(sessions, 'w2', 'metadata.json'), { type: 'wave', taskId: 'w2', status: 'complete', legs: [id, 'l2'], createdAt: NOW });
  json(path.join(sessions, 'l2', 'metadata.json'), { taskId: 'l2', status: 'error', model: 'm', createdAt: NOW });
  json(path.join(sessions, 'w3', 'metadata.json'), { type: 'wave', taskId: 'w3', status: 'running', legs: [id, 'l3'], createdAt: NOW,
    ...(pid ? { pid } : {}) });
  json(path.join(sessions, 'l3', 'metadata.json'), { taskId: 'l3', status: 'running', model: 'm', createdAt: NOW });
  fs.symlinkSync(outside, path.join(runSessions, LINK), DIR_LINK);
  fs.symlinkSync(outside, path.join(sessions, LINK), DIR_LINK);
  return { id, project, outside, runSessions, sessions, links: [path.join(runSessions, LINK), path.join(sessions, LINK)] };
}
const statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8')).status;

/**
 * Is `id` refused on `platform`, by the SAME rules the doors and the resolver apply: the task id pattern
 * (utils/validators.js :: validateTaskId, which session-manager.js :: assertTaskId uses), the
 * platform's name rule (utils/fence-names.js :: refusedName: `CON` is reserved on win32 only), and the
 * planted link itself, which another letter case also names where names ignore case (win32, darwin).
 * Anything else is an ordinary, missing session id: not refused, just not there.
 */
function refusedOn(platform, id) {
  if (typeof id !== 'string' || /[\\/]|\.\./.test(id) || !src('utils/validators').validateTaskId(id).valid) { return true; }
  if (src('utils/fence-names').refusedName(id, platform, true)) { return true; }
  return id === LINK || ((platform === 'win32' || platform === 'darwin') && id.toLowerCase() === LINK);
}

/** [label, run(project), control(result, tree)] */
const ENTRY_POINTS = [
  ['council status (CLI status and MCP amicus_status)', (p) => src('mcp-council-awareness').buildCouncilStatusPayload(p, 'r1'),
    (ret, t) => {
      expect(ret.legs.find((l) => l.taskId === 'l1')).toMatchObject({ status: 'running' });
      // a refused leg is one row that says so; an id the platform accepts is an ordinary missing leg
      expect(ret.legs.filter((l) => l.status === 'refused')).toHaveLength(refusedOn(process.platform, t.id) ? 1 : 0);
    }],
  ['council abort (CLI abort and MCP amicus_abort)', (p) => src('mcp-council-awareness').abortCouncilRun(p, 'r1'),
    (ret, t) => {
      expect(ret).toMatchObject({ aborted: true }); expect(statusOf(path.join(t.runSessions, 'l1'))).toBe('aborted');
      // the sub-wave id (unless empty: never a wave) and the leg id, named, when the platform refuses the id
      expect((ret.refused || []).length > 0).toBe(refusedOn(process.platform, t.id));
    }],
  ['MCP amicus_status <wave> (the leg rows, and the crashed-wave cascade write)', (p) => src('mcp-server').handlers.amicus_status({ taskId: 'w3' }, p),
    (ret, t) => { expect(JSON.parse(ret.content[0].text).legs.find((l) => l.taskId === 'l3')).toBeDefined(); expect(statusOf(path.join(t.sessions, 'l3'))).toBe('crashed'); },
    { pid: 2147483000 }],
  ['MCP amicus_abort <wave>', (p) => src('mcp-server').handlers.amicus_abort({ taskId: 'w3' }, p),
    (ret, t) => { expect(statusOf(path.join(t.sessions, 'l3'))).toBe('aborted'); }],
  ['CLI abort <wave>', (p) => src('cli-handlers-abort').handleAbort({ _: ['abort', 'w3'], cwd: p }),
    (ret, t) => { expect(statusOf(path.join(t.sessions, 'l3'))).toBe('aborted'); }],
  ['fan-out retry plan', (p) => src('sidecar/fanout-retry').buildRetryPlan('w2', p),
    (ret) => { expect(ret.eligible.map((e) => e.legId)).toEqual(['l2']); }],
];

let root;
beforeEach(() => { jest.resetModules(); root = tempRoot('id-hostility-'); });
afterEach(() => {
  jest.restoreAllMocks();
  // Links first, so the tree delete never goes through one.
  for (const d of [path.join(root, 'proj', 'council-r1', '.claude', 'amicus_sessions'), path.join(root, 'proj', '.claude', 'amicus_sessions')]) {
    try { fs.unlinkSync(path.join(d, LINK)); } catch { /* not planted */ }
  }
  fs.rmSync(root, { recursive: true, force: true });
});

const ROWS = [];
for (const [entry, run, control, opts] of ENTRY_POINTS) {
  for (const [label] of hostileIds('/r')) { ROWS.push([entry, label, run, control, opts || {}]); }
}

describe('a hostile id makes no entry point touch, write or delete anything outside its sessions dir', () => {
  test.each(ROWS)('%s: %s', async (_entry, label, run, control, opts) => {
    const id = new Map(hostileIds(root)).get(label);
    const t = seed(root, id, opts);
    if (opts.pid) { jest.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); }); }
    const before = snapshot(t.outside);
    const spy = installDecoySpy([t.outside]);
    let r;
    try { r = await capture(() => run(t.project)); } finally { spy.uninstall(); }
    expect({ label, touches: spy.touches, threw: r.threw ? r.threw.message : null }).toEqual({ label, touches: [], threw: null });
    expect(snapshot(t.outside)).toEqual(before);
    control(r.ret, t);
  });
});

describe('Windows: the planted link\'s real 8.3 short name is judged too', () => {
  const winOnly = process.platform === 'win32' ? test : test.skip;
  winOnly.each(ENTRY_POINTS.map(([entry, run, control, opts]) => [entry, run, control, opts || {}]))('%s', async (_entry, run, control, opts) => {
    const probe = seed(root, 'l0', opts);
    const id = shortName(probe.links[0]);
    for (const l of probe.links) { fs.unlinkSync(l); }
    fs.rmSync(path.join(root, 'proj'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'outside'), { recursive: true, force: true });
    if (!id) { return; } // short names are off on this volume: nothing to alias
    const t = seed(root, id, opts);
    expect(shortName(t.links[0])).toBe(id);
    if (opts.pid) { jest.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); }); }
    const before = snapshot(t.outside);
    const spy = installDecoySpy([t.outside]);
    let r;
    try { r = await capture(() => run(t.project)); } finally { spy.uninstall(); }
    expect({ id, touches: spy.touches, threw: r.threw ? r.threw.message : null }).toEqual({ id, touches: [], threw: null });
    expect(snapshot(t.outside)).toEqual(before);
    control(r.ret, t);
  });
});

describe('the doors themselves', () => {
  test.each(hostileIds('/r').map(([label]) => [label]))('%s: getSessionDir, resolveExistingSessionDir and getRunSessionDir refuse it, unlooked-at', (label) => {
    const id = new Map(hostileIds(root)).get(label);
    const t = seed(root, 'l9');
    const sm = src('session-manager');
    const spy = installDecoySpy([t.outside]);
    const out = [];
    try {
      for (const call of [() => sm.getSessionDir(t.project, id), () => sm.resolveExistingSessionDir(t.project, id),
        () => sm.getRunSessionDir(path.dirname(path.dirname(t.runSessions)), id)]) {
        try { out.push(['returned', call()]); } catch (e) { out.push(['refused', typeof e.message]); }
      }
    } finally { spy.uninstall(); }
    const want = refusedOn(process.platform, id) ? ['refused', 'string'] : ['returned', expect.any(String)];
    expect({ label, out, touches: spy.touches }).toEqual({ label, out: [want, want, want], touches: [] });
  });

  test('control: a plain id is accepted by every door', () => {
    const t = seed(root, 'l9');
    const sm = src('session-manager');
    expect(sm.getSessionDir(t.project, 'l2')).toBe(path.join(t.sessions, 'l2'));
    expect(sm.getRunSessionDir(path.dirname(path.dirname(t.runSessions)), 'l1')).toBe(path.join(t.runSessions, 'l1'));
  });

  test('control: the decoy spy sees a write through the planted link', () => {
    const t = seed(root, 'l9');
    const spy = installDecoySpy([t.outside]);
    try { src('utils/session-abort').markAborted(t.links[0], 'probe'); } finally { spy.uninstall(); }
    expect(spy.touches.length).toBeGreaterThan(0);
  });
});

describe('the platform rules, on a model filesystem for linux, darwin and win32 (every platform, on this machine)', () => {
  const { modelFs } = require('./helpers/model-fs');
  const PLATFORM_IDS = [['CON', 'CON'], ['con', 'con'], ['the link in another letter case', LINK.toUpperCase()], ['the link itself', LINK], ['a plain missing id', 'zz9']];
  const rows = [];
  for (const platform of ['linux', 'darwin', 'win32']) { for (const [label, id] of PLATFORM_IDS) { rows.push([platform, label, id]); } }
  test.each(rows)('%s: %s', (platform, _label, id) => {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const proj = platform === 'win32' ? 'C:\\m\\proj' : '/m/proj';
    const sessions = P.join(proj, '.claude', 'amicus_sessions');
    const m = modelFs(platform, { [P.parse(proj).root]: 'dir', [P.dirname(proj)]: 'dir', [proj]: 'dir', [P.join(proj, '.claude')]: 'dir', [sessions]: 'dir',
      [P.join(sessions, 'l2')]: 'dir', [P.join(sessions, LINK)]: { link: P.join(P.dirname(proj), 'outside') } });
    const sm = src('session-manager');
    const spy = require('./helpers/fs-touch-spy').installFsTouchSpy(['/m/proj', '\\m\\proj']); // a real call on the model's paths: refused
    let r;
    try { r = sm.resolveSessionsPath(proj, id, { fs: m.fs, platform, memo: null }); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect({ platform, id, ok: r.ok }).toEqual({ platform, id, ok: !refusedOn(platform, id) });
    if (r.ok) { expect(r).toMatchObject({ exists: false }); }
    expect(m.calls.some(([, p]) => String(p).toLowerCase().includes('outside'))).toBe(false);
  });
});
