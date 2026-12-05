'use strict';
/**
 * A trusted folder (src/utils/trusted-roots.js: TEMP, home, the process's own folder, AMICUS_PROJECT_DIR,
 * AMICUS_PROJECT_ROOTS, AMICUS_CONFIG_DIR) spelled otherwise than the file system stores it (a Windows 8.3
 * short name, a macOS link such as /var -> /private/var) is canonicalized through its real path before the
 * resolver walks below it; a short name or other spelling BELOW the folder is still refused.
 *
 * The model rows run on every host: a GitHub Windows runner's `C:\Users\RUNNER~1\AppData\Local\Temp`
 * (the short name is an alias the model's lstat answers for, as Windows does, while the listing shows only
 * `runneradmin`), and a macOS temp folder under the /var link. The real-fs rows need 8.3 names (Windows).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { modelFs } = require('../helpers/model-fs');
const { tempRoot, shortPath } = require('../helpers/temp-root');

const W = path.win32;
const LONG_TMP = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp';
const SHORT_TMP = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp';

/** The runner's drive as a model: the long names are listed; RUNNER~1 and OUTSID~1 are aliases only. */
function runnerModel(extra = {}) {
  const nodes = {
    'C:\\': 'dir', 'C:\\Users': 'dir', 'C:\\Users\\runneradmin': 'dir', 'C:\\Users\\runneradmin\\AppData': 'dir',
    'C:\\Users\\runneradmin\\AppData\\Local': 'dir', [LONG_TMP]: 'dir',
    [W.join(LONG_TMP, 'outside-run')]: 'dir', [W.join(LONG_TMP, 'outside folder long')]: 'dir',
    'D:\\': 'dir', 'D:\\a': 'dir', 'D:\\a\\proj': 'dir', ...extra,
  };
  const m = modelFs('win32', nodes, {
    'C:\\Users\\RUNNER~1': 'C:\\Users\\runneradmin',
    [W.join(LONG_TMP, 'OUTSID~1')]: W.join(LONG_TMP, 'outside folder long'),
  });
  // The model's realpath answers as Windows' native realpath does: the long spelling of the alias.
  m.fs.realpathSync = (p) => { m.calls.push(['realpath', p]); return W.resolve(String(p)).replace(/^C:\\Users\\RUNNER~1/i, 'C:\\Users\\runneradmin'); };
  return m;
}

const lw = () => require('../../src/utils/fence-resolver');
const opts = (m, extra = {}) => ({ io: m.fs, platform: 'win32', memo: null, trustedRoots: [SHORT_TMP], ...extra });

describe('Windows model: TEMP spelled with an 8.3 short name (the GitHub runner)', () => {
  test('a path that repeats the trusted short spelling as its prefix is walked from the long spelling', () => {
    const m = runnerModel();
    const r = lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'outside-run'), opts(m));
    expect(r).toEqual({ ok: true, physical: W.join(LONG_TMP, 'outside-run'), exists: true });
    const fresh = lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'new-run'), opts(m));
    expect(fresh).toEqual({ ok: true, physical: W.join(LONG_TMP, 'new-run'), exists: false });
  });

  test('the prefix match is by components, ignoring letter case as Windows does', () => {
    const m = runnerModel();
    const lower = W.join(SHORT_TMP.toLowerCase(), 'outside-run');
    expect(lw().resolvePhysical('D:\\a\\proj', lower, opts(m))).toMatchObject({ ok: true, physical: W.join(LONG_TMP, 'outside-run') });
    // `Temp2` shares the text `Temp` but is not below the folder: it is walked from the drive, and refused there.
    expect(lw().resolvePhysical('D:\\a\\proj', `${SHORT_TMP}2\\x`, opts(m))).toMatchObject({ ok: false, reason: 'name' });
  });

  test('a short name BELOW the trusted folder is still refused', () => {
    const m = runnerModel();
    const r = lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'OUTSID~1', 'x'), opts(m));
    expect(r).toMatchObject({ ok: false, reason: 'name' });
    const viaLong = lw().resolvePhysical('D:\\a\\proj', W.join(LONG_TMP, 'OUTSID~1', 'x'), opts(m));
    expect(viaLong).toMatchObject({ ok: false, reason: 'name' });
  });

  test('a short spelling that is not a trusted folder\'s is refused, as before', () => {
    const m = runnerModel();
    const r = lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'outside-run'), opts(m, { trustedRoots: ['C:\\Elsewhere'] }));
    expect(r).toMatchObject({ ok: false, reason: 'name' });
    expect(lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'outside-run'), opts(m, { trustedRoots: false })))
      .toMatchObject({ ok: false, reason: 'name' });
  });

  test('realpath is asked for the trusted folder only, never for the path below it', () => {
    const m = runnerModel();
    lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'outside-run'), opts(m));
    expect(m.calls.filter(([k]) => k === 'realpath').map(([, p]) => p).sort()).toEqual([SHORT_TMP, 'D:\\a\\proj']); // the two trusted folders
  });

  test('a walk with a link limit (a run dir\'s files, the sessions dir) takes no trusted folder', () => {
    const m = runnerModel();
    const r = lw().resolvePhysical('D:\\a\\proj', W.join(SHORT_TMP, 'outside-run'), opts(m, { linkDepth: 0 }));
    expect(r).toMatchObject({ ok: false, reason: 'name' });
  });

  test('a walk from the drive root (a client root) uses the trusted folder\'s long spelling', () => {
    const m = runnerModel();
    expect(lw().resolvePhysical('C:\\', W.join(SHORT_TMP, 'outside-run'), opts(m)))
      .toEqual({ ok: true, physical: W.join(LONG_TMP, 'outside-run'), exists: true });
  });

  test('a path under the project by the project\'s real spelling only is spelled from that real path', () => {
    const m = runnerModel({ [W.join(LONG_TMP, 'proj')]: 'dir', [W.join(LONG_TMP, 'proj', 'run')]: 'dir' });
    const r = lw().resolvePhysical(W.join(SHORT_TMP, 'proj'), W.join(LONG_TMP, 'proj', 'run'), opts(m, { trustedRoots: false }));
    expect(r).toEqual({ ok: true, physical: W.join(LONG_TMP, 'proj', 'run'), exists: true });
  });

  test('a trailing-dot or trailing-space sibling of the trusted folder is not the trusted folder', () => {
    const m = runnerModel();
    for (const sib of [`${SHORT_TMP}.`, `${SHORT_TMP} `]) {
      expect(lw().resolvePhysical('D:\\a\\proj', `${sib}\\outside-run`, opts(m))).toMatchObject({ ok: false });
    }
  });

  test('a walk from a filesystem root takes a trusted folder BELOW it; a walk from a project does not jump to one', () => {
    const m = runnerModel({ 'C:\\Users\\runneradmin\\proj': 'dir' });
    const fromRoot = lw().resolvePhysical('C:\\', W.join(SHORT_TMP, 'outside-run'), opts(m));
    expect(fromRoot).toMatchObject({ ok: true, physical: W.join(LONG_TMP, 'outside-run') });
    // From the project C:\Users\runneradmin (which holds TEMP): the walk steps down from the project, as before.
    m.calls.length = 0;
    const fromProject = lw().resolvePhysical('C:\\Users\\runneradmin', W.join(LONG_TMP, 'outside-run'), opts(m, { trustedRoots: [LONG_TMP] }));
    expect(fromProject).toMatchObject({ ok: true, physical: W.join(LONG_TMP, 'outside-run') });
    expect(m.calls.filter(([k, p]) => k === 'realpath' && p === LONG_TMP)).toEqual([]);
  });
});

describe('a trusted folder whose own spelling goes through a link (Windows model)', () => {
  // AMICUS_PROJECT_DIR = C:\u\link, a junction to C:\u\proj\sub; the project is C:\u\proj.
  const model = () => {
    const m = modelFs('win32', { 'C:\\': 'dir', 'C:\\u': 'dir', 'C:\\u\\proj': 'dir', 'C:\\u\\proj\\sub': 'dir',
      'C:\\u\\proj\\sub\\run': 'dir', 'C:\\u\\link': { link: 'C:\\u\\proj\\sub' } });
    m.fs.realpathSync = (p) => { m.calls.push(['realpath', p]); return W.resolve(String(p)).replace(/^C:\\u\\link/i, 'C:\\u\\proj\\sub'); };
    return m;
  };
  const o = (m, extra) => ({ io: m.fs, platform: 'win32', memo: null, trustedRoots: ['C:\\u\\link'], ...extra });

  test('without an `inside` rule the path is used at the trusted folder\'s real path', () => {
    expect(lw().resolvePhysical('C:\\u\\proj', 'C:\\u\\link\\run', o(model())))
      .toEqual({ ok: true, physical: 'C:\\u\\proj\\sub\\run', exists: true });
  });

  test('with the `inside` rule every link on the way is judged as before: the link is refused before it is stepped through', () => {
    const m = model();
    expect(lw().resolvePhysical('C:\\u\\proj', 'C:\\u\\link\\run', o(m, { inside: true }))).toMatchObject({ ok: false, reason: 'outside' });
    expect(m.calls.filter(([k]) => k === 'realpath').map(([, p]) => p)).not.toContain('C:\\u\\link');
  });
});

describe('macOS model: the temp folder under the /var link', () => {
  const P = path.posix;
  const nodes = { '/': 'dir', '/var': { link: 'private/var' }, '/private': 'dir', '/private/var': 'dir', '/private/var/folders': 'dir',
    '/private/var/folders/T': 'dir', '/private/var/folders/T/run': 'dir', '/Users': 'dir', '/Users/me': 'dir', '/Users/me/proj': 'dir' };
  const model = () => {
    const m = modelFs('darwin', nodes);
    m.fs.realpathSync = (p) => { m.calls.push(['realpath', p]); return P.resolve(String(p)).replace(/^\/var(\/|$)/, '/private/var$1'); };
    return m;
  };

  test('a run dir under the linked temp folder is used at its real spelling', () => {
    const m = model();
    const r = lw().resolvePhysical('/Users/me/proj', '/var/folders/T/run', { io: m.fs, platform: 'darwin', memo: null, trustedRoots: ['/var/folders/T'] });
    expect(r).toEqual({ ok: true, physical: '/private/var/folders/T/run', exists: true });
    expect(m.calls.filter(([k]) => k === 'realpath').map(([, p]) => p).sort()).toEqual(['/Users/me/proj', '/var/folders/T']); // the two trusted folders
  });

  test('a project under the temp folder spelled through the link keeps the given spelling of the project', () => {
    const m = model();
    const r = lw().resolvePhysical('/var/folders/T', 'run', { io: m.fs, platform: 'darwin', memo: null, trustedRoots: ['/var/folders/T'] });
    // (`exists` is not compared: the model's lstat does not go through the /var link, the operating system's does.)
    expect(r).toMatchObject({ ok: true, physical: '/var/folders/T/run' });
  });
});

describe('trustedPrefix: which folder is trusted, by text only', () => {
  const { trustedPrefix, trustedRootTexts } = require('../../src/utils/trusted-roots');
  test('the deepest folder whose components lead the path; none for a sibling or a network root', () => {
    expect(trustedPrefix(W, 'C:\\T\\a\\b', 'win32', ['C:\\', 'C:\\T', 'C:\\T\\a'])).toEqual({ root: 'C:\\T\\a', rel: 'b' });
    expect(trustedPrefix(W, 'C:\\Tx\\a', 'win32', ['C:\\T'])).toBeNull();
    expect(trustedPrefix(W, '\\\\192.0.2.5\\s\\a', 'win32', ['\\\\192.0.2.5\\s'])).toBeNull();
    expect(trustedPrefix(path.posix, '/tmp/a', 'linux', ['/TMP'])).toBeNull();
  });
  test('the sources: TEMP, home, the process folder and the amicus folder variables', () => {
    const saved = { d: process.env.AMICUS_PROJECT_DIR, r: process.env.AMICUS_PROJECT_ROOTS };
    try {
      process.env.AMICUS_PROJECT_DIR = path.resolve('/amicus-trusted-d');
      process.env.AMICUS_PROJECT_ROOTS = [path.resolve('/amicus-trusted-r1'), 'relative-not-used', ''].join(path.delimiter);
      const t = trustedRootTexts();
      for (const p of [os.tmpdir(), os.homedir(), process.cwd(), path.resolve('/amicus-trusted-d'), path.resolve('/amicus-trusted-r1'), process.env.AMICUS_CONFIG_DIR]) {
        expect(t).toContain(p);
      }
      expect(t).not.toContain('relative-not-used');
    } finally {
      for (const [k, v] of [['AMICUS_PROJECT_DIR', saved.d], ['AMICUS_PROJECT_ROOTS', saved.r]]) { if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; } }
    }
  });
});

// Real 8.3 names: only where the volume makes them (Windows); elsewhere registered as skipped.
const root = tempRoot('trusted-spelling-');
const longTmp = path.join(root, 'Temporary Folder Long');
fs.mkdirSync(path.join(longTmp, 'Below Folder Long'), { recursive: true });
const shortTmp = shortPath(longTmp);
const realShort = shortTmp ? test : test.skip;
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('real file system with an 8.3 short TEMP', () => {
  beforeEach(() => { jest.spyOn(os, 'tmpdir').mockReturnValue(shortTmp || longTmp); });
  afterEach(() => { jest.restoreAllMocks(); });

  realShort('a run dir outside the project, spelled with the short TEMP, passes the writers\' door at its long spelling', () => {
    const { guardRunDir } = require('../../src/council/run-dir-guard');
    const proj = path.join(root, 'proj'); fs.mkdirSync(proj, { recursive: true });
    const g = guardRunDir(proj, path.join(shortTmp, 'out-run'));
    expect(g).toEqual({ ok: true, physical: path.join(longTmp, 'out-run'), exists: false });
  });

  realShort('a short name below the short TEMP is refused, naming the spelling', () => {
    const { guardRunDir } = require('../../src/council/run-dir-guard');
    const below = shortPath(path.join(longTmp, 'Below Folder Long'));
    const g = guardRunDir(path.join(root, 'proj'), path.join(shortTmp, path.basename(below), 'out-run'));
    expect(g.ok).toBe(false);
    expect(g.message).toMatch(/is not spelled as the folder stores it/);
  });

  realShort('an outside run dir recorded with the short TEMP is judged as outside the project, not as a spelling', () => {
    const { fenceRunDir } = require('../../src/utils/path-fence');
    fs.mkdirSync(path.join(longTmp, 'rec-run'), { recursive: true });
    expect(fenceRunDir(path.join(root, 'proj'), path.join(shortTmp, 'rec-run'))).toEqual({ ok: false, reason: 'escapes' });
  });
});

describe('real file system: the root an MCP client declares, spelled with 8.3 short names', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  const fakeServer = (p) => ({ server: { getClientCapabilities: () => ({ roots: {} }),
    listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(p).href }] }) } });

  realShort('is used at its long spelling, wherever it lies', async () => {
    jest.spyOn(os, 'tmpdir').mockReturnValue(path.resolve('/amicus-no-such-temp')); // not under a trusted folder by text
    const { getClientRoot } = require('../../src/mcp-client-root');
    const { canonicalProjectPath } = require('../../src/utils/project-path');
    expect(await getClientRoot(fakeServer(shortTmp))).toBe(canonicalProjectPath(longTmp));
  });

  realShort('a short spelling that names no folder is not used', async () => {
    const { getClientRoot } = require('../../src/mcp-client-root');
    expect(await getClientRoot(fakeServer(path.join(shortTmp, 'NOSUCH~1')))).toBeNull();
  });

  // Only the prefix up to the respelled component goes through realpath: a link AFTER it is walked by the resolver,
  // so a link whose target the text gate refuses (a decoy marked as a network location) is never followed.
  realShort('a link after the respelled component is judged by the text gate before it is followed', async () => {
    const { markRemote } = require('../helpers/hostile-tree'); // before the tmpdir spy: it probes the temp folder on load
    const { installDecoySpy } = require('../helpers/fs-decoy-spy');
    jest.spyOn(os, 'tmpdir').mockReturnValue(path.resolve('/amicus-no-such-temp'));
    const host = path.join(longTmp, 'Client Root Long');
    const decoy = path.join(root, 'decoy-client-root');
    fs.mkdirSync(host, { recursive: true });
    fs.mkdirSync(decoy, { recursive: true });
    fs.symlinkSync(decoy, path.join(host, 'lnk'), 'junction');
    try {
      markRemote([decoy]);
      const spy = installDecoySpy([decoy]);
      let got;
      try { got = await require('../../src/mcp-client-root').getClientRoot(fakeServer(path.join(shortPath(host), 'lnk'))); } finally { spy.uninstall(); }
      expect({ got, touches: spy.touches }).toEqual({ got: null, touches: [] });
    } finally { fs.unlinkSync(path.join(host, 'lnk')); }
  });

  realShort('a link AT the refused component is not respelled', async () => {
    jest.spyOn(os, 'tmpdir').mockReturnValue(path.resolve('/amicus-no-such-temp'));
    const target = path.join(longTmp, 'Link Target Long');
    const link = path.join(longTmp, 'Junction Folder Long');
    fs.mkdirSync(target, { recursive: true });
    fs.symlinkSync(target, link, 'junction');
    try {
      const short = shortPath(link);
      expect(await require('../../src/mcp-client-root').getClientRoot(fakeServer(short))).toBeNull();
    } finally { fs.unlinkSync(link); }
  });
});
