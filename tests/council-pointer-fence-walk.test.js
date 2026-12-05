'use strict';
/**
 * Every reader of a council pointer, walked with every filesystem door watched: fs sync and callback
 * functions, fs.realpathSync.native and fs.promises (tests/helpers/fs-touch-spy.js). For each planted
 * network or device run dir, each reader answers its usual not-found / "escapes" result WITHOUT a
 * single filesystem call on the planted path, and promptly. The same walk plants the path one level
 * deeper, as a stage's `project` inside an in-project run.json, for the readers that follow that field.
 *
 * Runs on every platform: the spy refuses (never forwards) a call on a planted path, so nothing can
 * reach the network even when a reader is broken, and the Windows-root rule is applied on every
 * platform. The macOS /net form is walked only on darwin, the one platform whose gate refuses it.
 * Only TEST-NET-1 (192.0.2.0/24, RFC 5737) addresses and placeholder names are planted.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');

// [label, planted run dir, marker that identifies it in an fs argument]
const FORMS = [
  ['UNC', '\\\\192.0.2.1\\share\\x', '192.0.2.1'],
  ['forward-slash UNC', '//192.0.2.1/share/x', '192.0.2.1'],
  ['mixed-slash UNC', '\\/192.0.2.1/share\\x', '192.0.2.1'],
  ['device-namespace UNC', '\\\\?\\UNC\\192.0.2.1\\share\\x', '192.0.2.1'],
  ['device-namespace UNC (dot)', '\\\\.\\UNC\\192.0.2.1\\share\\x', '192.0.2.1'],
  ['WebDAV-style host', '\\\\192.0.2.1@SSL\\share\\x', '192.0.2.1'],
  ['local administrative share', '\\\\localhost\\c$\\x', 'localhost'],
  ['IPv6-literal host name', '\\\\fe80--1.ipv6-literal.net\\share\\x', 'fe80--1'],
];
const NET_FORM = ['macOS /net automount', '/net/192.0.2.1/export', '/net/192.0.2.1'];

let root;
beforeEach(() => {
  jest.resetModules();
  root = tempRoot('ptr-walk-');
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

/** A fresh project whose pointer `council-u1.json` names `runDir`. */
function plantPointer(runDir) {
  const project = fs.mkdtempSync(path.join(root, 'proj-'));
  fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-u1.json'), JSON.stringify({ runId: 'u1', runDir }));
  return project;
}
/** A fresh project with a real in-project running run whose stage names `stageProject` as its root. */
function plantStage(stageProject) {
  const project = fs.mkdtempSync(path.join(root, 'proj-'));
  const runDir = path.join(project, 'council-u1');
  fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-u1.json'), JSON.stringify({ runId: 'u1', runDir }));
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'u1', status: 'running',
    createdAt: '2026-12-03T00:00:00.000Z', bench: ['a', 'b'], stages: [{ name: 'stage1', status: 'running', project: stageProject, waveId: 'w1' }] }));
  return project;
}
/** Run fn with stdout/stderr/console captured and process.exit turned into a return value. */
async function capture(fn) {
  let out = ''; let err = '';
  const spies = [
    jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += String(s); return true; }),
    jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err += String(s); return true; }),
    jest.spyOn(console, 'log').mockImplementation((...a) => { out += `${a.join(' ')}\n`; }),
    jest.spyOn(console, 'error').mockImplementation((...a) => { err += `${a.join(' ')}\n`; }),
    jest.spyOn(process, 'exit').mockImplementation((c) => { throw Object.assign(new Error('exited'), { exitCode: c }); }),
  ];
  let ret;
  try { ret = await fn(); } catch (e) {
    if (e.message !== 'exited') { throw e; }
    ret = e.exitCode;
  } finally { for (const s of spies) { s.mockRestore(); } }
  return { ret, out, err };
}
/** One Workspace IPC channel through the REAL handlers and default deps (openExternal refused). */
function ipc(project, channel, ...args) {
  const handlers = {}; const wc = {};
  require('../electron/ipc-workspace').registerWorkspaceHandlers(() => ({ webContents: wc, isDestroyed: () => false, close() {} }),
    { project, nonce: 'n', ipc: { handle: (c, f) => { handlers[c] = f; } }, deps: { openExternal: () => { throw new Error('openExternal reached'); } } });
  return handlers[channel]({ sender: wc }, ...args);
}
const NOT_FOUND = /not found in project/;
const ESCAPES = 'run directory escapes project';
const mcp = () => require('../src/mcp-server').handlers;

// [label, run(project) -> result, check(result)] for a pointer naming a planted path.
const POINTER_READERS = [
  ['CLI status --json', (p) => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'u1'], cwd: p, json: true }),
    (r) => { expect(r.ret).toBe(1); expect(JSON.parse(r.out).error.message).toMatch(NOT_FOUND); }],
  ['CLI abort', (p) => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'u1'], cwd: p }),
    (r) => { expect(r.ret).toBe(1); expect(r.err).toContain('Session u1 not found'); }],
  ['CLI watch --json', (p) => require('../src/cli-handlers-watch').handleWatch({ _: ['watch', 'u1'], project: p, json: true }),
    (r) => { expect(r.ret).toBe(1); expect(JSON.parse(r.out).error.code).toBe('BAD_SESSION'); }],
  ['CLI list --json', (p) => require('../src/sidecar/read').listSidecars({ project: p, json: true }),
    (r) => { expect(r.out).toBe('No amicus sessions found.\n'); }],
  ['CLI list --search', (p) => require('../src/sidecar/read').listSidecars({ project: p, search: 'u1' }),
    (r) => { expect(r.out).toContain('No amicus sessions found.'); }],
  ['CLI pack save --from-run', (p) => require('../src/cli-handlers-pack').handlePack({ _: ['pack', 'save', 'walk'], 'from-run': 'u1', cwd: p, json: true }),
    (r) => { expect(r.ret).toBe(1); expect(JSON.parse(r.out).error.message).toBe('Error: Session u1 not found'); }],
  ['MCP amicus_status', (p) => mcp().amicus_status({ taskId: 'u1' }, p),
    (r) => { expect(r.ret.isError).toBe(true); expect(r.ret.content[0].text).toMatch(NOT_FOUND); }],
  ['MCP amicus_abort', (p) => mcp().amicus_abort({ taskId: 'u1' }, p),
    (r) => { expect(r.ret.isError).toBe(true); expect(r.ret.content[0].text).toMatch(NOT_FOUND); }],
  ['MCP amicus_wait', (p) => mcp().amicus_wait({ taskId: 'u1', timeoutMs: 1000 }, p),
    (r) => { expect(r.ret.isError).toBe(true); expect(r.ret.content[0].text).toMatch(NOT_FOUND); }],
  ['MCP amicus_list', (p) => mcp().amicus_list({}, p),
    (r) => { expect(r.ret.content[0].text).toBe('No amicus sessions found.'); }],
  ['watch loop handed the planted dir', (p) => require('../src/observe/watch-render').runWatchLoop(
    { kind: 'council', id: 'u1', runDir: require('../src/council/run-state').readPointer(p, 'u1').runDir }, { json: true }, p,
    { statusFn: async () => { throw new Error('status must not be polled'); }, sleep: async () => {}, isTTY: false }),
  (r) => { expect(r.ret).toBe(1); }],
  ['Workspace scanCouncilRuns', (p) => require('../src/workspace/run-scan').scanCouncilRuns(p),
    (r) => { expect(r.ret).toHaveLength(1); expect(r.ret[0].error).toBe(ESCAPES); }],
  ['Workspace getRunDetail', (p) => require('../src/workspace/run-detail').getRunDetail(p, 'u1'),
    (r) => { expect(r.ret.error).toBe(ESCAPES); }],
  ['Workspace readRunArtifact', (p) => require('../src/workspace/artifact-guard').readRunArtifact(p, 'u1', 'verdict.json'),
    (r) => { expect(r.ret).toEqual({ error: ESCAPES }); }],
  ['IPC workspace:list-runs', (p) => ipc(p, 'workspace:list-runs'), (r) => { expect(r.ret[0].error).toBe(ESCAPES); }],
  ['IPC workspace:get-run', (p) => ipc(p, 'workspace:get-run', 'u1'), (r) => { expect(r.ret.error).toBe(ESCAPES); }],
  ['IPC workspace:read-artifact', (p) => ipc(p, 'workspace:read-artifact', 'u1', 'verdict.json'), (r) => { expect(r.ret).toEqual({ error: ESCAPES }); }],
  ['IPC workspace:open-report', (p) => ipc(p, 'workspace:open-report', 'u1'), (r) => { expect(r.ret).toEqual({ ok: false, error: ESCAPES }); }],
  ['IPC workspace:get-live', (p) => ipc(p, 'workspace:get-live', 'u1'), (r) => { expect(r.ret.ok).toBe(false); }],
  ['IPC workspace:abort-run', (p) => ipc(p, 'workspace:abort-run', 'u1'), (r) => { expect(r.ret.ok).toBe(false); }],
  ['IPC workspace:fold', (p) => ipc(p, 'workspace:fold', 'u1'), (r) => { expect(r.ret).toEqual({ ok: false, error: ESCAPES }); }],
];

// Readers that follow a stage's `project` out of an in-project run.json, and what each answers.
const STAGE_READERS = [
  ['CLI status --json', (p) => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'u1'], cwd: p, json: true }),
    (r) => { expect(r.ret).toBe(0); expect(JSON.parse(r.out)).toMatchObject({ runId: 'u1', legsTotal: null }); }],
  ['CLI abort', (p) => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'u1'], cwd: p }),
    (r) => { expect(r.ret).toBe(0); expect(r.out).toContain('marked as aborted (0 running leg(s) aborted)'); }],
  ['MCP amicus_status', (p) => mcp().amicus_status({ taskId: 'u1' }, p),
    (r) => { expect(JSON.parse(r.ret.content[0].text)).toMatchObject({ runId: 'u1', legsTotal: null }); }],
  ['MCP amicus_abort', (p) => mcp().amicus_abort({ taskId: 'u1' }, p),
    (r) => { expect(JSON.parse(r.ret.content[0].text)).toMatchObject({ status: 'aborted', legsAborted: 0 }); }],
  ['IPC workspace:get-live', (p) => ipc(p, 'workspace:get-live', 'u1'), (r) => { expect(r.ret.ok).toBe(true); }],
  ['IPC workspace:abort-run', (p) => ipc(p, 'workspace:abort-run', 'u1'), (r) => { expect(r.ret.ok).toBe(true); }],
];

async function walk(plant, readerRun, check, forms) {
  for (const [, planted, marker] of forms) {
    const project = plant(planted);
    const spy = installFsTouchSpy([marker]);
    const t0 = Date.now();
    let r;
    try { r = await capture(() => readerRun(project)); } finally { spy.uninstall(); }
    expect({ planted, touches: spy.touches }).toEqual({ planted, touches: [] });
    expect(Date.now() - t0).toBeLessThan(2000);
    check(r);
  }
}

describe('a pointer naming a network or device root: no reader touches it', () => {
  test.each(POINTER_READERS)('%s', async (_label, run, check) => { await walk(plantPointer, run, check, FORMS); });
});

describe('a stage project naming a network or device root inside an in-project run.json: never followed', () => {
  test.each(STAGE_READERS)('%s', async (_label, run, check) => { await walk(plantStage, run, check, FORMS); });
});

// A run.json's briefing template is copied into a pack and later resolved on disk, so `pack save
// --from-run` keeps it only when it is a plain name (src/pack/pack-run-fields.js :: fenceRunPack).
describe('a run.json template naming a network or device root: pack save --from-run never resolves it', () => {
  let cfg; const PINNED_CONFIG_DIR = process.env.AMICUS_CONFIG_DIR; // the hermetic pin (tests/setup/hermetic-config-dir.js), restored after each test
  beforeEach(() => { cfg = fs.mkdtempSync(path.join(root, 'cfg-')); process.env.AMICUS_CONFIG_DIR = cfg; });
  afterEach(() => { process.env.AMICUS_CONFIG_DIR = PINNED_CONFIG_DIR; });
  /** A fresh project with a real in-project complete run whose run.json records `template` as its template. */
  function plantTemplate(template) {
    const project = fs.mkdtempSync(path.join(root, 'proj-'));
    const runDir = path.join(project, 'council-u1');
    fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
    fs.mkdirSync(runDir);
    fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-u1.json'), JSON.stringify({ runId: 'u1', runDir }));
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'u1', status: 'complete',
      bench: ['vendorx/a', 'vendorx/b'], chair: 'vendorx/c', options: {}, template: { name: template } }));
    return project;
  }
  test('CLI pack save --from-run', async () => {
    await walk(plantTemplate, (p) => require('../src/cli-handlers-pack').handlePack({ _: ['pack', 'save', 'walk'], 'from-run': 'u1', cwd: p, json: true }),
      (r) => { expect(r.ret).toBe(0); expect(JSON.parse(fs.readFileSync(path.join(cfg, 'packs', 'walk.json'), 'utf-8')).briefing).toBeUndefined(); },
      FORMS);
  });
});

// The /net rule is darwin-only (src/utils/path-fence.js :: passesRootGate), so only a Mac can walk it;
// tests/utils/path-fence-root-gate.test.js pins the rule itself on every platform by injection.
const darwinOnly = process.platform === 'darwin' ? test : test.skip;
describe('macOS: a pointer naming a /net automount path', () => {
  darwinOnly.each(POINTER_READERS)('%s', async (_label, run, check) => { await walk(plantPointer, run, check, [NET_FORM]); });
});
