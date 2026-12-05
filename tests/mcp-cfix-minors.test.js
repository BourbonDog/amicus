'use strict';
/**
 * Smaller rules of the MCP path door and its callers (lane cfix, fix round 1):
 * - a refusal never repeats the agent's argument (an empty briefingFile; a project outside the allowed roots);
 * - a FILE that is a symlink, as the last component, is refused (injected model filesystem: this machine
 *   cannot make file symlinks), and a file with more than one name on disk (a hard link) is refused;
 * - `amicus abort --all` prints session ids through the terminal sanitizer.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { modelFs } = require('./helpers/model-fs');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { capture } = require('./helpers/hostile-tree');

let root; let saved;
beforeEach(() => {
  saved = { roots: process.env.AMICUS_PROJECT_ROOTS, dir: process.env.AMICUS_PROJECT_DIR };
  delete process.env.AMICUS_PROJECT_ROOTS; delete process.env.AMICUS_PROJECT_DIR;
  root = tempRoot('mcp-minors-');
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [['AMICUS_PROJECT_ROOTS', saved.roots], ['AMICUS_PROJECT_DIR', saved.dir]]) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
});
const helpers = () => ({ spawnFn: () => {}, clientName: 'cowork', autoOpen: { decide: () => false, launch: () => {} } });

test('an empty briefingFile is refused without repeating its path', async () => {
  const f = path.join(root, 'empty-brief-7c.md');
  fs.writeFileSync(f, '   ');
  const res = await require('../src/mcp-council-run').handleCouncilRunTool({ briefingFile: f, models: ['gemini', 'gpt'] }, root, helpers());
  expect(res.content[0].text).toBe('briefingFile is empty.');
});

test('a project outside the allowed roots is refused without repeating its path', async () => {
  const outside = path.join(root, 'outside-proj-7c');
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(root, 'home'));
  jest.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'));
  jest.spyOn(os, 'tmpdir').mockReturnValue(path.join(root, 'home', 'tmp'));
  jest.spyOn(process, 'cwd').mockReturnValue(path.join(root, 'home'));
  let err;
  try { await require('../src/mcp-server').resolveProjectDir(outside, null); } catch (e) { err = e; }
  expect(err && err.message).toMatch(/^project is not inside a folder amicus accepts as a project over MCP/);
  expect(err.message).not.toContain('outside-proj-7c');
});

test('a file symlink as the LAST component is refused as a link (model filesystem), with no real call', () => {
  const tmp = path.join(root, 'tmp');
  jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
  const platform = process.platform === 'win32' ? 'win32' : 'linux';
  const m = modelFs(platform, { [path.parse(tmp).root]: 'dir', [tmp]: 'dir', [path.join(tmp, 'x.md')]: 'file', [path.join(tmp, 'brief.md')]: { link: path.join(tmp, 'x.md') } });
  for (const d of path.relative(path.parse(tmp).root, tmp).split(path.sep).reduce((acc, c) => [...acc, path.join(acc.length ? acc[acc.length - 1] : path.parse(tmp).root, c)], [])) { m.set(d, 'dir'); }
  const all = installFsTouchSpy(['mcp-minors-']);
  let r;
  try { r = require('../src/mcp-path-door').agentPath(path.join(tmp, 'brief.md'), { label: 'briefingFile', deps: { fs: m.fs, platform, memo: null } }); } finally { all.uninstall(); }
  expect(all.touches).toEqual([]);
  expect(r.message).toMatch(/^briefingFile goes through a link \(brief\.md\)/);
  expect(m.calls.filter(([op]) => op === 'readlink')).toEqual([]); // its target is never read
});

test('a briefing file with a second name on disk (a hard link) is refused', async () => {
  const f = path.join(root, 'b.md');
  fs.writeFileSync(f, 'a briefing');
  fs.linkSync(f, path.join(root, 'other-name.md'));
  const res = await require('../src/mcp-council-run').handleCouncilRunTool({ briefingFile: f, models: ['gemini', 'gpt'] }, root, helpers());
  expect(res.content[0].text).toMatch(/^briefingFile is a file shared with another name on disk \(a hard link\)/);
});

test('abort --all prints each session id through the terminal sanitizer', async () => {
  const ESC = String.fromCodePoint(0x1b);
  jest.spyOn(require('../src/sidecar/read'), 'enumerateSessions').mockReturnValue([{ id: `cafe${ESC}]0;x` }]);
  jest.spyOn(require('../src/session-manager'), 'resolveExistingSessionDir').mockReturnValue(path.join(root, 'nowhere'));
  jest.spyOn(require('../src/utils/session-abort'), 'markAborted').mockReturnValue(true);
  const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort'], all: true, cwd: root }));
  expect(r.out).toMatch(/^Aborted cafe/m);
  expect(r.out).not.toContain(ESC);
});

test('an outDir link that leads out of the project is refused before its target is looked at (the resolver walk enforces `inside`)', () => {
  const { installDecoySpy } = require('./helpers/fs-decoy-spy');
  const project = path.join(root, 'proj'); const decoy = path.join(root, 'decoy');
  fs.mkdirSync(project); fs.mkdirSync(path.join(decoy, 'inner'), { recursive: true });
  fs.symlinkSync(decoy, path.join(project, 'out'), process.platform === 'win32' ? 'junction' : 'dir');
  const spy = installDecoySpy([decoy]);
  let g;
  try { g = require('../src/council/run-dir-guard').guardRunDir(project, path.join(project, 'out', 'inner'), { inside: true, flag: 'an outDir' }); } finally { spy.uninstall(); fs.unlinkSync(path.join(project, 'out')); }
  expect(spy.touches).toEqual([]);
  expect(g.message).toMatch(/leads, through a link, to a folder outside the project/);
});

describe("the MCP client's declared root is walked by the resolver before anything else", () => {
  const serverWith = (dir) => ({ server: { getClientCapabilities: () => ({ roots: {} }),
    listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(dir).href }] }) } });
  test('a root reached through a link to a network location is not used, and its target is not touched', async () => {
    const { installDecoySpy } = require('./helpers/fs-decoy-spy');
    const { markRemote } = require('./helpers/hostile-tree');
    const decoy = path.join(root, 'decoy'); fs.mkdirSync(path.join(decoy, 'ws'), { recursive: true });
    fs.mkdirSync(path.join(root, 'c'));
    fs.symlinkSync(decoy, path.join(root, 'c', 'share'), process.platform === 'win32' ? 'junction' : 'dir');
    markRemote([decoy]);
    const spy = installDecoySpy([decoy]);
    let got;
    try { got = await require('../src/mcp-server').resolveProjectDir(undefined, serverWith(path.join(root, 'c', 'share', 'ws'))); } finally { spy.uninstall(); fs.unlinkSync(path.join(root, 'c', 'share')); }
    expect(spy.touches).toEqual([]);
    expect(got).not.toMatch(/share/);
  });
  test('control: a plain declared root is used, at its physical path', async () => {
    const ws = path.join(root, 'ws'); fs.mkdirSync(ws);
    const got = await require('../src/mcp-server').resolveProjectDir(undefined, serverWith(ws));
    expect(got).toBe(require('../src/utils/project-path').canonicalProjectPath(ws));
  });
});

test('a briefing that cannot be read is refused with its error code only, never its path', async () => {
  const f = path.join(root, 'secret-name-7c.md');
  fs.writeFileSync(f, 'a briefing');
  const orig = fs.readFileSync;
  jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...a) => {
    if (String(p) === f) { throw Object.assign(new Error(`EIO: i/o error, open '${f}'`), { code: 'EIO' }); }
    return orig.call(fs, p, ...a);
  });
  const res = await require('../src/mcp-council-run').handleCouncilRunTool({ briefingFile: f, models: ['gemini', 'gpt'] }, root, helpers());
  expect(res.content[0].text).toBe('Cannot read briefingFile (EIO).');
});
