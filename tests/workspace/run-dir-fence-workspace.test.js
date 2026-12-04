'use strict';
/**
 * The Council Workspace's four pointer readers (run-scan.js :: scanCouncilRuns, run-detail.js ::
 * getRunDetail, artifact-guard.js :: readRunArtifact, electron/ipc-workspace.js workspace:open-report)
 * go through src/utils/path-fence.js :: fenceRunDir: a pointer naming a network or device root other
 * than the project's is refused before any filesystem call, and no refused or unreadable result
 * carries the pointer's raw runDir or an OS error message. Planted paths use TEST-NET-1 only, and the
 * fs spy refuses (never forwards) any call on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { scanCouncilRuns } = require('../../src/workspace/run-scan');
const { getRunDetail } = require('../../src/workspace/run-detail');
const { readRunArtifact } = require('../../src/workspace/artifact-guard');
const { outsideRunHint } = require('../../src/council/outside-run-hint');
const { registerWorkspaceHandlers } = require('../../electron/ipc-workspace');

const UNC = '\\\\192.0.2.1\\share\\x';
// eslint-disable-next-line no-control-regex
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;

let root; let project; let spy;
beforeEach(() => {
  root = tempRoot('ws-root-gate-');
  project = path.join(root, 'proj');
  fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
  spy = installFsTouchSpy(['192.0.2.1']);
});
afterEach(() => {
  spy.uninstall();
  fs.rmSync(root, { recursive: true, force: true });
});
const plant = (id, runDir) => fs.writeFileSync(
  path.join(project, '.claude', 'amicus_sessions', `council-${id}.json`), JSON.stringify({ runId: id, runDir }));

/** ONE injected fence filesystem around a recording realpath (fence-resolver.js :: resolveFenceFs). */
const fenceFs = (realpathSync) => ({ realpathSync, lstatSync: () => ({ isSymbolicLink: () => false }),
  readlinkSync: () => { throw Object.assign(new Error('not a link'), { code: 'EINVAL' }); }, readdirSync: () => [] });

function openReport(realpathSync) {
  const handlers = {}; const wc = {};
  registerWorkspaceHandlers(() => ({ webContents: wc, isDestroyed: () => false }), {
    project, nonce: 'n', ipc: { handle: (c, f) => { handlers[c] = f; } },
    deps: { openExternal: jest.fn(), ...(realpathSync ? { fs: fenceFs(realpathSync) } : {}) },
  });
  return handlers['workspace:open-report']({ sender: wc }, 'u1');
}

describe('a pointer naming a network root is refused before any filesystem call', () => {
  test('scanCouncilRuns: an "escapes" row with the safe hint and no runDir', () => {
    plant('u1', UNC);
    const [row] = scanCouncilRuns(project);
    expect(row).toMatchObject({ runId: 'u1', runDir: null, error: 'run directory escapes project' });
    expect(row.hint).toBe(outsideRunHint(project, 'u1', { runDir: UNC }));
    expect(spy.touches).toEqual([]);
  });

  test('getRunDetail: "escapes", the safe hint, no runDir', () => {
    plant('u1', UNC);
    const d = getRunDetail(project, 'u1');
    expect(d).toMatchObject({ runId: 'u1', runDir: null, error: 'run directory escapes project' });
    expect(d.hint).toBe(outsideRunHint(project, 'u1', { runDir: UNC }));
    expect(spy.touches).toEqual([]);
  });

  test('readRunArtifact: "run directory escapes project" and the injected realpath never sees the path', () => {
    plant('u1', UNC);
    const realpathSync = jest.fn((p) => p);
    expect(readRunArtifact(project, 'u1', 'verdict.json', { fs: fenceFs(realpathSync) })).toEqual({ error: 'run directory escapes project' });
    expect(realpathSync.mock.calls.filter((c) => String(c[0]).includes('192.0.2.1'))).toEqual([]);
    expect(spy.touches).toEqual([]);
  });

  test('workspace:open-report: "run directory escapes project" and deps.realpathSync never sees the path', async () => {
    plant('u1', UNC);
    const realpathSync = jest.fn((p) => p);
    expect(await openReport(realpathSync)).toEqual({ ok: false, error: 'run directory escapes project' });
    expect(realpathSync.mock.calls.filter((c) => String(c[0]).includes('192.0.2.1'))).toEqual([]);
  });

  test('workspace:open-report with the real realpath: refused, no filesystem call on the path', async () => {
    plant('u1', UNC);
    expect(await openReport(null)).toEqual({ ok: false, error: 'run directory escapes project' });
    expect(spy.touches).toEqual([]);
  });
});

describe('an unreadable run dir: no raw runDir, no OS error text, only an errno', () => {
  const HOSTILE = 'nope-X\u001b[31m\u202eY\r\nZ';

  test('scanCouncilRuns and getRunDetail: a missing in-project dir with control and bidi characters in its name', () => {
    plant('u1', path.join(project, HOSTILE));
    const [row] = scanCouncilRuns(project);
    expect(row).toMatchObject({ runId: 'u1', runDir: null, error: 'run dir unreadable (ENOENT)' });
    expect(getRunDetail(project, 'u1')).toEqual({ runId: 'u1', runDir: null, error: 'run dir unreadable (ENOENT)' });
    expect(CONTROL_OR_BIDI.test(JSON.stringify(row))).toBe(false);
    expect(JSON.stringify(row)).not.toContain('nope-X');
  });

  test.each([[12345], [{ a: 1 }], [['x']]])('a non-string runDir %p is "run dir unreadable (EINVAL)" with runDir null', (value) => {
    plant('u1', value);
    const [row] = scanCouncilRuns(project);
    expect(row).toMatchObject({ runId: 'u1', runDir: null, error: 'run dir unreadable (EINVAL)' });
    expect(getRunDetail(project, 'u1')).toEqual({ runId: 'u1', runDir: null, error: 'run dir unreadable (EINVAL)' });
  });

  test('an in-project run that escapes through a link carries no raw runDir either', () => {
    const outside = path.join(root, 'outside-run');
    fs.mkdirSync(outside);
    const link = path.join(project, 'linked-run');
    fs.symlinkSync(outside, link, 'junction');
    plant('u1', link);
    const [row] = scanCouncilRuns(project);
    expect(row).toMatchObject({ runId: 'u1', runDir: null, error: 'run directory escapes project' });
    expect('hint' in row).toBe(false);
  });
});
