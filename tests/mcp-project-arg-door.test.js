'use strict';
/**
 * An agent-supplied path argument is not looked at before its components are judged: the first
 * filesystem contact is the resolver's component walk (src/utils/fence-resolver.js), in which a link is
 * followed only when its target passes the text gate. `project` (every tool, through
 * mcp-server.js :: resolveProjectDir and getProjectDir), `outDir` (amicus_verdict, amicus_council_run),
 * `briefingFile`, `claudeReviewFile` and a path-form `pack` (tests/mcp-agent-file-door.test.js) all go
 * through it. project-root-allowlist.js :: isAllowedProjectRoot never decides a candidate on its lexical
 * path when the walk refused it or could not read it; a candidate that does not exist yet is judged by the
 * physical path of its deepest existing folder plus its plain-name tail.
 *
 * A "network" link here is a junction/symlink to a LOCAL decoy that the text gate is made to judge as a
 * network path (tests/helpers/hostile-tree.js :: markRemote); the decoy spy refuses any call reaching it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { installDecoySpy } = require('./helpers/fs-decoy-spy');
const { markRemote } = require('./helpers/hostile-tree');
const { modelFs } = require('./helpers/model-fs');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let decoy; let saved;
beforeEach(() => {
  saved = { roots: process.env.AMICUS_PROJECT_ROOTS, dir: process.env.AMICUS_PROJECT_DIR };
  delete process.env.AMICUS_PROJECT_ROOTS; delete process.env.AMICUS_PROJECT_DIR;
  root = tempRoot('mcp-project-door-');
  project = path.join(root, 'proj');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(path.join(project, 'local'), { recursive: true });
  fs.mkdirSync(path.join(decoy, 'deeper'), { recursive: true });
  fs.symlinkSync(decoy, path.join(project, 'share'), DIR_LINK); // stands in for a link to a share
  fs.symlinkSync(path.join(project, 'local'), path.join(project, 'near'), DIR_LINK); // a link to a local, allowed folder
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const l of ['share', 'near']) { try { fs.unlinkSync(path.join(project, l)); } catch { /* gone */ } }
  fs.rmSync(root, { recursive: true, force: true });
  for (const [k, v] of [['AMICUS_PROJECT_ROOTS', saved.roots], ['AMICUS_PROJECT_DIR', saved.dir]]) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
});

/** fn with the decoy judged a network path and every call that reaches it refused and recorded. */
async function throughShare(fn) {
  markRemote([decoy]);
  const spy = installDecoySpy([decoy]);
  let out; let threw = null;
  try { out = await fn(); } catch (e) { threw = e; } finally { spy.uninstall(); }
  return { out, threw, touches: spy.touches };
}

describe('a component that is a link to a network location: refused, with no filesystem call through it', () => {
  test('resolveProjectDir', async () => {
    const r = await throughShare(() => require('../src/mcp-server').resolveProjectDir(path.join(project, 'share', 'deeper'), null));
    expect(r.touches).toEqual([]);
    expect(r.threw && r.threw.message).toMatch(/^project is, or goes through a link to, a network or device location/);
  });

  test('getProjectDir falls back to the trusted chain', async () => {
    const r = await throughShare(() => require('../src/mcp-server').getProjectDir(path.join(project, 'share', 'deeper')));
    expect(r.touches).toEqual([]);
    expect(r.out).not.toMatch(/share/);
  });

  test('a tool handler handed such a project', async () => {
    const r = await throughShare(() => require('../src/mcp-server').handlers.amicus_status({ taskId: 'abc123', project: path.join(project, 'share', 'deeper') }));
    expect(r.touches).toEqual([]);
  });

  test('isAllowedProjectRoot', async () => {
    const r = await throughShare(() => require('../src/project-root-allowlist').isAllowedProjectRoot(path.join(project, 'share', 'deeper')));
    expect(r).toEqual({ out: false, threw: null, touches: [] });
  });

  test('amicus_verdict outDir (a record that builds, so the outDir door is what answers)', async () => {
    const record = { schemaVersion: 2, type: 'council-tally',
      meta: { runId: 'r1', runType: 'headless', date: 'd', chair: 'deepseek', models: ['gemini', 'gpt'], claudeInCouncil: false },
      findings: [], rankings: [], streetCred: [], runStats: [], tierCounts: { Confirmed: 0, Contested: 0, Singleton: 0, Disputed: 0 }, judged: true };
    const r = await throughShare(() => require('../src/mcp-server').handlers.amicus_verdict(
      { outDir: path.join('share', 'out'), render: true, record, decisions: [] }, project));
    expect(r.touches).toEqual([]);
    expect(r.out.isError).toBe(true);
    expect(r.out.content[0].text).toMatch(/^The run directory .* is, or is reached through a link to, a network or device location/);
  });
});

describe('isAllowedProjectRoot never decides a candidate on its lexical path when it cannot be resolved', () => {
  test('a candidate whose folder cannot be read (EIO) is not allowed', () => {
    const bad = path.join(project, 'local');
    const fail = (p) => { if (path.resolve(String(p)).toLowerCase().startsWith(bad.toLowerCase())) { throw Object.assign(new Error('EIO'), { code: 'EIO' }); } };
    for (const k of ['lstatSync', 'statSync', 'readdirSync', 'existsSync']) {
      const orig = fs[k];
      jest.spyOn(fs, k).mockImplementation((p, ...a) => { fail(p); return orig.call(fs, p, ...a); });
    }
    const native = fs.realpathSync.native;
    jest.spyOn(fs.realpathSync, 'native').mockImplementation((p, ...a) => { fail(p); return native(p, ...a); });
    expect(require('../src/project-root-allowlist').isAllowedProjectRoot(path.join(bad, 'x'))).toBe(false);
  });

  test('a candidate that does not exist yet, below an allowed folder, is allowed (placed below its physical parent)', () => {
    expect(require('../src/project-root-allowlist').isAllowedProjectRoot(path.join(project, 'local', 'new', 'dir'))).toBe(true);
  });

  test('a candidate that does not exist yet, below a link to a local folder outside the allowed roots, is not', () => {
    // A model of the host's own path shape (no real call reaches it: none of these paths exists).
    const platform = process.platform === 'win32' ? 'win32' : 'linux';
    const at = (...p) => path.resolve('/amicus-model-h', ...p);
    const elsewhere = path.resolve('/amicus-model-elsewhere');
    const m = modelFs(platform, { [path.parse(at()).root]: 'dir', [at()]: 'dir', [at('p')]: 'dir', [at('p', 'out')]: { link: elsewhere }, [elsewhere]: 'dir' });
    jest.spyOn(os, 'homedir').mockReturnValue(at());
    jest.spyOn(process, 'cwd').mockReturnValue(at());
    jest.spyOn(os, 'tmpdir').mockReturnValue(at('tmp'));
    const allow = require('../src/project-root-allowlist');
    const all = require('./helpers/fs-touch-spy').installFsTouchSpy(['amicus-model-']);
    let r1; let r2;
    try {
      r1 = allow.isAllowedProjectRoot(at('p', 'out', 'new'), [], { fs: m.fs, platform });
      r2 = allow.isAllowedProjectRoot(at('p', 'new'), [], { fs: m.fs, platform });
    } finally { all.uninstall(); }
    expect(all.touches).toEqual([]); // the injected fs reaches the roots' realpath too (no real call)
    expect(r1).toBe(false);
    expect(r2).toBe(true);
  });
});

describe('control: no change for ordinary layouts', () => {
  test('a plain local project', async () => {
    const { resolvedPath } = require('../src/project-root-allowlist');
    expect(await require('../src/mcp-server').resolveProjectDir(path.join(project, 'local'), null)).toBe(resolvedPath(path.join(project, 'local')));
  });

  test('a project reached through a link to a local, allowed folder is used at its PHYSICAL path', async () => {
    const { resolvedPath } = require('../src/project-root-allowlist');
    const spy = installDecoySpy([path.join(project, 'local')], { refuse: false, textBelow: [path.join(project, 'near')] });
    let got; let sync;
    try {
      got = await require('../src/mcp-server').resolveProjectDir(path.join(project, 'near'), null);
      sync = require('../src/mcp-server').getProjectDir(path.join(project, 'near'));
    } finally { spy.uninstall(); }
    expect(got).toBe(resolvedPath(path.join(project, 'local')));
    expect(sync).toBe(resolvedPath(path.join(project, 'local')));
    expect(spy.touches.length).toBeGreaterThan(0);
    expect(spy.below).toEqual([]); // nothing spelled through the link
  });

  test('a tool call on a project reached through a link works at the physical path: sessions land in the link target', async () => {
    const res = await require('../src/mcp-server').handlers.amicus_list({ project: path.join(project, 'near') }, await require('../src/mcp-server').resolveProjectDir(path.join(project, 'near'), null));
    expect(res.content[0].text).toBe('No amicus sessions found.');
    expect(require('../src/session-manager').getSessionDir(await require('../src/mcp-server').resolveProjectDir(path.join(project, 'near'), null), 'cafe0001'))
      .toBe(path.join(project, 'local', '.claude', 'amicus_sessions', 'cafe0001'));
  });

  const winOnly = process.platform === 'win32' ? test : test.skip;
  winOnly('a project on a share listed in AMICUS_PROJECT_ROOTS (model filesystem: no real call on the share)', () => {
    const share = path.win32.join('//192.0.2.7/share');
    process.env.AMICUS_PROJECT_ROOTS = share;
    const m = modelFs('win32', { [share]: 'dir', [path.win32.join(share, 'proj')]: 'dir' });
    const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
    const all = installFsTouchSpy(['192.0.2.7']);
    let ok;
    try { ok = require('../src/project-root-allowlist').isAllowedProjectRoot(path.win32.join(share, 'proj'), [], { fs: m.fs, platform: 'win32' }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(ok).toBe(true);
  });
});
