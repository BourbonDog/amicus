'use strict';
/**
 * An MCP tool argument that names a directory or file (`project`, and amicus_council_run's
 * `briefingFile` and `claudeReviewFile`, and the `pack` of amicus_start / amicus_fanout /
 * amicus_council_run) comes from an agent, which hostile repository content can steer. Such a value
 * is judged by its TEXT before any filesystem call (project-root-allowlist.js :: passesPathTextRule):
 * a network, device or macOS /net path is accepted only when it lies, by text, under an allowed
 * project root (home, cwd, tmp, AMICUS_PROJECT_DIR / AMICUS_PROJECT_ROOTS, the client root). A local
 * path is unaffected. CLI arguments the user types (--cwd, --project, --out-dir) are not restricted.
 * Planted paths use TEST-NET-1 only; the fs spy refuses (never forwards) any call on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const mcp = require('../src/mcp-server');
// Required lazily, so the reader tests above report their own result before these exports exist.
const passesPathTextRule = (...a) => require('../src/project-root-allowlist').passesPathTextRule(...a);
const mcpPathArgsError = (...a) => require('../src/mcp-path-args').mcpPathArgsError(...a);
beforeAll(() => { try { require('../src/mcp-path-args'); } catch { /* not written yet: those tests fail on their own */ } });
const { handleCouncilRunTool } = require('../src/mcp-council-run');

const MARKERS = ['192.0.2.7', 'localhost'];
const REMOTE = [
  ['a UNC share', '\\\\192.0.2.7\\share\\proj'],
  ['a forward-slash UNC share', '//192.0.2.7/share/proj'],
  ['a device-namespace UNC', '\\\\?\\UNC\\192.0.2.7\\share\\proj'],
  ['the local administrative share', '\\\\localhost\\c$\\proj'],
];

/** Run fn with EVERY filesystem call refused and recorded: pure code records none. */
function pure(fn) {
  const all = installFsTouchSpy(['']);
  try { return { value: fn(), touches: all.touches }; } finally { all.uninstall(); }
}

let saved;
beforeEach(() => { saved = { dir: process.env.AMICUS_PROJECT_DIR, roots: process.env.AMICUS_PROJECT_ROOTS }; delete process.env.AMICUS_PROJECT_ROOTS; });
afterEach(() => {
  if (saved.dir === undefined) { delete process.env.AMICUS_PROJECT_DIR; } else { process.env.AMICUS_PROJECT_DIR = saved.dir; }
  if (saved.roots === undefined) { delete process.env.AMICUS_PROJECT_ROOTS; } else { process.env.AMICUS_PROJECT_ROOTS = saved.roots; }
});

describe('the MCP project argument is judged by its text before any filesystem call', () => {
  test.each(REMOTE)('resolveProjectDir refuses %s with a fixed message and no filesystem call', async (_label, p) => {
    const spy = installFsTouchSpy(MARKERS);
    let err;
    try { await mcp.resolveProjectDir(p, null); } catch (e) { err = e; } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(err && err.message).toMatch(/^project names a network or device path outside the allowed project roots/);
    expect(err.message).not.toContain('192.0.2.7');
  });

  test.each(REMOTE)('getProjectDir ignores %s and falls back, with no filesystem call on it', (_label, p) => {
    const spy = installFsTouchSpy(MARKERS);
    let dir;
    try { dir = mcp.getProjectDir(p); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(dir).not.toContain('192.0.2.7');
  });

  test('a tool handler handed such a project never touches it', async () => {
    const spy = installFsTouchSpy(MARKERS);
    try { await mcp.handlers.amicus_status({ taskId: 'abc123', project: REMOTE[0][1] }, undefined); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
  });

  test('a local project under an allowed root still resolves', async () => {
    const dir = tempRoot('mcp-text-rule-');
    try {
      const { resolvedPath } = require('../src/project-root-allowlist');
      expect(await mcp.resolveProjectDir(dir, null)).toBe(resolvedPath(dir));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('passesPathTextRule: pure, network roots accepted only under an allowed root by text', () => {
  test.each(REMOTE)('refuses %s when no allowed root contains it', (_label, p) => {
    expect(pure(() => passesPathTextRule(p))).toEqual({ value: false, touches: [] });
  });

  test('accepts a share path that lies under an AMICUS_PROJECT_ROOTS share, by text', () => {
    process.env.AMICUS_PROJECT_ROOTS = '\\\\192.0.2.7\\share';
    expect(pure(() => passesPathTextRule('\\\\192.0.2.7\\share\\proj', [], 'win32'))).toEqual({ value: true, touches: [] });
    expect(pure(() => passesPathTextRule('\\\\192.0.2.7\\other\\proj', [], 'win32'))).toEqual({ value: false, touches: [] });
  });

  test('accepts a share path under an extra (client) root, by text', () => {
    expect(pure(() => passesPathTextRule('//192.0.2.7/share/proj/x', ['\\\\192.0.2.7\\share\\proj'], 'win32'))).toEqual({ value: true, touches: [] });
  });

  test('darwin: a /net path is refused unless under an allowed root; linux adds nothing', () => {
    expect(pure(() => passesPathTextRule('/net/192.0.2.7/x', [], 'darwin'))).toEqual({ value: false, touches: [] });
    expect(pure(() => passesPathTextRule('/net/192.0.2.7/x', [], 'linux'))).toEqual({ value: true, touches: [] });
  });

  test.each([['C:\\Users\\me\\repo'], ['/home/me/repo'], ['relative\\dir'], ['nightly-pack']])('passes the local value %p', (p) => {
    expect(pure(() => passesPathTextRule(p))).toEqual({ value: true, touches: [] });
  });

  test.each([[''], [null], [12345], [{}]])('refuses the non-string or empty value %p', (v) => {
    expect(pure(() => passesPathTextRule(v))).toEqual({ value: false, touches: [] });
  });
});

describe('amicus_council_run and pack path arguments', () => {
  const project = os.tmpdir();
  test.each([['briefingFile'], ['claudeReviewFile'], ['pack']])('mcpPathArgsError refuses a network %s, naming the argument only', (key) => {
    const r = pure(() => mcpPathArgsError({ briefingFile: 'b.md', [key]: REMOTE[0][1] }, project));
    expect(r.touches).toEqual([]);
    expect(r.value).toBe(`${key} names a network or device path outside the allowed project roots; pass a local path, or add its root to AMICUS_PROJECT_ROOTS.`);
  });

  test('mcpPathArgsError passes local values and an ordinary pack name', () => {
    expect(pure(() => mcpPathArgsError({ briefingFile: 'b.md', claudeReviewFile: 'r.md', pack: 'nightly' }, project))).toEqual({ value: null, touches: [] });
  });

  test('handleCouncilRunTool refuses a network briefingFile before reading it (nothing is spawned)', async () => {
    const spawnFn = jest.fn(() => { throw new Error('must not spawn'); });
    const spy = installFsTouchSpy(MARKERS);
    let res;
    try {
      res = await handleCouncilRunTool({ briefingFile: REMOTE[0][1] }, project,
        { spawnFn, clientName: 'test', autoOpen: { decide: () => false, launch: () => {} } });
    } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(spawnFn).not.toHaveBeenCalled();
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('briefingFile names a network or device path');
  });

  test.each([['amicus_start'], ['amicus_fanout']])('%s refuses a network pack path before reading it', async (tool) => {
    const spy = installFsTouchSpy(MARKERS);
    let res;
    try { res = await mcp.handlers[tool]({ pack: REMOTE[0][1], prompt: 'x', model: 'vendorx/a', models: ['vendorx/a', 'vendorx/b'] }, project); }
    finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('pack names a network or device path');
  });

  test('amicus_council_run refuses a network pack path before reading it (as amicus_start and amicus_fanout do)', async () => {
    const spawnFn = jest.fn(() => { throw new Error('must not spawn'); });
    const spy = installFsTouchSpy(MARKERS);
    let res;
    try {
      res = await handleCouncilRunTool({ briefingFile: 'b.md', pack: REMOTE[0][1] }, project,
        { spawnFn, clientName: 'cowork', autoOpen: { decide: () => false, launch: () => {} } });
    } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(spawnFn).not.toHaveBeenCalled();
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('pack names a network or device path');
  });
});
