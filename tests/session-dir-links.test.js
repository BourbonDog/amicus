'use strict';
/**
 * A project's `.claude` directory, its sessions directory (`.claude/amicus_sessions`) and the entries
 * in it can be links: one `.claude` shared across git worktrees, a dotfiles-managed `.claude`, a
 * project that is the home directory while `~/.claude` is a link. Such a link is FOLLOWED when its
 * target passes the text gate (a local directory), for readers and writers alike, with outputs
 * byte-identical to a real directory. It is REFUSED, by getSessionDir, the session path resolver, the
 * pointer readers, `amicus list` and `amicus_list`, only when a target is a network, device or (macOS)
 * /net path, cannot be read, or a chain is too long; the refusal names the entry and says what to do.
 *
 * Links here are real junctions/symlinks to LOCAL directories, a Windows junction to a TEST-NET-1 UNC
 * path (creating one writes only the link), or an injected model filesystem (every platform). The fs
 * spy refuses any real call on a planted address.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { getSessionDir, sessionsPathRefusal } = require('../src/session-manager');
const { safeSessionDir } = require('../src/utils/session-path');
const runState = require('../src/council/run-state');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const winOnly = process.platform === 'win32' ? test : test.skip;
const REMEDY = 'Replace it with a real directory, or with a link to a local one.';

let root;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sessdir-links-'))); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

/** A project whose session store holds one council run and one ordinary session. */
function populate(project) {
  const runDir = path.join(project, 'council-ab12');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'ab12',
    status: 'complete', createdAt: '2026-12-03T00:00:00.000Z', bench: ['a', 'b'], stages: [] }));
  runState.writePointer(project, 'ab12', runDir);
  const sd = getSessionDir(project, 'cafe0001');
  fs.mkdirSync(sd, { recursive: true });
  fs.writeFileSync(path.join(sd, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', status: 'complete', model: 'm',
    createdAt: '2026-12-03T00:00:00.000Z' }));
}
async function listJson(project) {
  let out = '';
  jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += String(s); return true; });
  jest.spyOn(console, 'log').mockImplementation((...a) => { out += `${a.join(' ')}\n`; });
  await require('../src/sidecar/read').listSidecars({ project, json: true });
  const mcp = (await require('../src/mcp-server').handlers.amicus_list({}, project)).content[0].text;
  jest.restoreAllMocks();
  return { cli: out, mcp };
}

describe('a link to a LOCAL directory is followed, for readers and writers, as a real directory', () => {
  test.each([['.claude'], [path.join('.claude', 'amicus_sessions')]])('%s as a junction/symlink: same outputs as a real directory', async (linked) => {
    const realProject = path.join(root, 'real-proj');
    fs.mkdirSync(realProject);
    populate(realProject);

    const project = path.join(root, 'linked-proj');
    fs.mkdirSync(path.dirname(path.join(project, linked)), { recursive: true });
    const shared = path.join(root, 'shared');
    fs.mkdirSync(shared);
    fs.symlinkSync(shared, path.join(project, linked), DIR_LINK);
    populate(project); // the WRITERS (writePointer, getSessionDir + mkdir) go through the link

    expect(getSessionDir(project, 'cafe0001')).toBe(path.join(project, '.claude', 'amicus_sessions', 'cafe0001'));
    expect(safeSessionDir(project, 'cafe0001')).toBe(path.join(project, '.claude', 'amicus_sessions', 'cafe0001'));
    expect(runState.readPointer(project, 'ab12')).toEqual({ runId: 'ab12', runDir: path.join(project, 'council-ab12') });
    const a = await listJson(realProject);
    const b = await listJson(project);
    expect(b).toEqual(a);
    expect(JSON.parse(b.cli).map((r) => r.id).sort()).toEqual(['ab12', 'cafe0001']);
  });

  test('a session ENTRY that is a link to another directory inside the sessions dir is followed', () => {
    const project = path.join(root, 'proj');
    const elsewhere = path.join(project, '.claude', 'amicus_sessions', 'kept');
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'metadata.json'), JSON.stringify({ taskId: 'cafe0002', status: 'complete', model: 'm' }));
    fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
    fs.symlinkSync(elsewhere, path.join(project, '.claude', 'amicus_sessions', 'cafe0002'), DIR_LINK);
    expect(getSessionDir(project, 'cafe0002')).toBe(path.join(project, '.claude', 'amicus_sessions', 'cafe0002'));
    expect(require('../src/sidecar/read').enumerateSessions(project).map((r) => r.id)).toContain('cafe0002');
  });
});

describe('a link whose target is a network path is refused, naming the entry, with no call on the target', () => {
  function linkUnc(project, rel) {
    fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
    fs.symlinkSync('\\\\192.0.2.3\\share\\x', path.join(project, rel), 'junction');
  }
  winOnly.each([['.claude'], [path.join('.claude', 'amicus_sessions')], [path.join('.claude', 'amicus_sessions', 'cafe0003')]])(
    '%s as a junction to a UNC path', async (rel) => {
      const project = path.join(root, 'proj');
      fs.mkdirSync(project);
      linkUnc(project, rel);
      const spy = installFsTouchSpy(['192.0.2.3']);
      const realpaths = jest.spyOn(fs, 'realpathSync');
      try {
        expect(() => getSessionDir(project, 'cafe0003')).toThrow(`The project's ${rel} is a link to a network, device or unreadable location, or out of its directory, which amicus does not follow. ${REMEDY}`);
        expect(() => safeSessionDir(project, 'cafe0003')).toThrow(REMEDY);
        expect(runState.listPointers(project)).toEqual([]);
        expect(runState.readPointer(project, 'ab12')).toBeNull();
        expect(require('../src/sidecar/read').enumerateSessions(project)).toEqual([]);
        expect((await require('../src/mcp-server').handlers.amicus_list({}, project)).content[0].text).toBe('No amicus sessions found.');
      } finally { spy.uninstall(); }
      expect(spy.touches).toEqual([]);
      expect(realpaths.mock.calls.filter(([p]) => String(p).startsWith(path.join(project, rel)))).toEqual([]);
    });

  // The same rule on every platform, through an injected model filesystem.
  test.each([
    ['darwin', '/p', '/p/.claude', '/net/192.0.2.3/x', '.claude'],
    ['darwin', '/p', '/p/.claude/amicus_sessions', '../../net/192.0.2.3/x', '.claude/amicus_sessions'],
    ['win32', 'C:\\p', 'C:\\p\\.claude', '//192.0.2.3/share', '.claude'],
  ])('%s: %s -> %s is refused by its text and never looked at', (platform, project, linkAt, target, rel) => {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const calls = [];
    const isLink = (p) => P.resolve(p) === P.resolve(linkAt);
    const io = {
      realpathSync: (p) => { calls.push(['realpath', p]); return p; },
      lstatSync: (p) => { calls.push(['lstat', p]); return { isSymbolicLink: () => isLink(p) }; },
      readlinkSync: (p) => { calls.push(['readlink', p]); return target; },
      readdirSync: (p) => { calls.push(['readdir', p]); return []; },
    };
    const all = installFsTouchSpy(['']);
    let msg;
    try { msg = sessionsPathRefusal(project, 'cafe0003', { fs: io, platform }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(msg).toBe(`The project's ${P.normalize(rel)} is a link to a network, device or unreadable location, or out of its directory, which amicus does not follow. ${REMEDY}`);
    expect(calls.filter(([, p]) => /192\.0\.2\.3/.test(p))).toEqual([]);
  });
});

// What a reader opens INSIDE a session (wave, leg) dir is guarded too (link-walk.js :: SESSION_DIR_ENTRIES):
// a link there is followed only to a gated target inside the sessions dir.
describe('a file a reader opens in a session dir, as a link out of the sessions dir', () => {
  test('metadata.json as a directory link to outside the project: getSessionDir refuses, naming it', () => {
    const project = path.join(root, 'proj');
    const sd = path.join(project, '.claude', 'amicus_sessions', 'cafe0005');
    fs.mkdirSync(sd, { recursive: true });
    fs.mkdirSync(path.join(root, 'outside-meta'));
    fs.symlinkSync(path.join(root, 'outside-meta'), path.join(sd, 'metadata.json'), DIR_LINK);
    expect(() => getSessionDir(project, 'cafe0005'))
      .toThrow(`The project's ${path.join('.claude', 'amicus_sessions', 'cafe0005', 'metadata.json')} is a link to a network`);
  });

  test('darwin model: progress.json -> /net/<host>/p is refused with no call on the target', () => {
    const calls = [];
    const links = { '/p/.claude/amicus_sessions/cafe0006/progress.json': '/net/192.0.2.3/p' };
    const dirs = new Set(['/', '/p', '/p/.claude', '/p/.claude/amicus_sessions', '/p/.claude/amicus_sessions/cafe0006']);
    const has = (p) => Object.prototype.hasOwnProperty.call(links, path.posix.resolve(p));
    const io = {
      realpathSync: (p) => { calls.push(['realpath', p]); return path.posix.resolve(p); },
      lstatSync: (p) => { calls.push(['lstat', p]); if (has(p) || dirs.has(path.posix.resolve(p))) { return { isSymbolicLink: () => has(p) }; } throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
      readlinkSync: (p) => { calls.push(['readlink', p]); return links[path.posix.resolve(p)]; },
      readdirSync: (p) => { calls.push(['readdir', p]); return []; },
    };
    const all = installFsTouchSpy(['']);
    let msg;
    try { msg = sessionsPathRefusal('/p', 'cafe0006', { fs: io, platform: 'darwin' }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(msg).toContain("The project's .claude/amicus_sessions/cafe0006/progress.json is a link");
    expect(calls.filter(([, p]) => /192\.0\.2\.3/.test(p))).toEqual([]);
  });
});

describe('ordinary layouts are unchanged', () => {
  test('a real sessions directory: no refusal, the canonical path', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    expect(sessionsPathRefusal(project, 'cafe0004')).toBeNull();
    expect(getSessionDir(project, 'cafe0004')).toBe(path.join(project, '.claude', 'amicus_sessions', 'cafe0004'));
  });
});
