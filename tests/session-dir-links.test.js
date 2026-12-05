'use strict';
/**
 * A project's `.claude` directory and its sessions directory (`.claude/amicus_sessions`) can be links:
 * a `.claude` kept in another folder of the project, a project that is the home directory while
 * `~/.claude` is a link. Such a link is FOLLOWED when its target passes the text gate (a local directory)
 * and the sessions directory stays inside the project (tests/session-dir-inside-project.test.js), for
 * readers and writers alike, and the session path amicus returns is the PHYSICAL
 * one the resolver reached (src/utils/fence-resolver.js, contract point 1). It is REFUSED when its target
 * is a network, device or (macOS) /net path, cannot be read, or a chain is too long.
 *
 * BELOW the sessions directory amicus owns every entry and never creates a link, so a link there (a
 * session entry, or anything directly inside a session dir) is refused wherever it points (contract
 * point 4). Each refusal names the entry and says what to do.
 *
 * Links here are real junctions/symlinks to LOCAL directories, a Windows junction to a TEST-NET-1 UNC
 * path (creating one writes only the link), or an injected model filesystem (every platform). The fs
 * spy refuses any real call on a planted address.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
// Links first: a junction to an unreachable target defeats a plain recursive remove (Node 22 on Windows).
const { removeTree } = require('./helpers/fs-decoy-spy');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { getSessionDir, sessionsPathRefusal } = require('../src/session-manager');
const { safeSessionDir } = require('../src/utils/session-path');
const runState = require('../src/council/run-state');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const winOnly = process.platform === 'win32' ? test : test.skip;
const WAY = (rel) => `The project's ${rel} is a link to a network, device or unreadable location, which amicus does not follow. `
  + 'Replace it with a real directory, or with a link to a local one.';
const BELOW = (rel) => `The project's ${rel} is a link inside amicus's sessions directory, where amicus creates no links and `
  + 'follows none. Replace it with the real file or directory.';

let root;
beforeEach(() => { root = tempRoot('sessdir-links-'); });
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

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

describe('a link to a LOCAL directory inside the project on the way is followed, for readers and writers; the physical path is returned', () => {
  test.each([['.claude', ''], [path.join('.claude', 'amicus_sessions'), 'amicus_sessions']])('%s as a junction/symlink: same listings as a real directory', async (linked, under) => {
    const realProject = path.join(root, 'real-proj');
    fs.mkdirSync(realProject);
    populate(realProject);

    const project = path.join(root, 'linked-proj');
    fs.mkdirSync(path.dirname(path.join(project, linked)), { recursive: true });
    const shared = path.join(project, 'shared');
    fs.mkdirSync(shared);
    fs.symlinkSync(shared, path.join(project, linked), DIR_LINK);
    populate(project); // the WRITERS (writePointer, getSessionDir + mkdir) go through the link

    const physical = path.join(shared, ...(under ? [] : ['amicus_sessions']), 'cafe0001');
    expect(getSessionDir(project, 'cafe0001')).toBe(physical);
    expect(safeSessionDir(project, 'cafe0001')).toBe(physical);
    expect(runState.readPointer(project, 'ab12')).toEqual({ runId: 'ab12', runDir: path.join(project, 'council-ab12') });
    const a = await listJson(realProject);
    const b = await listJson(project);
    expect(b).toEqual(a);
    expect(JSON.parse(b.cli).map((r) => r.id).sort()).toEqual(['ab12', 'cafe0001']);
  });
});

describe('below the sessions dir no link is followed, wherever it points', () => {
  test('a session ENTRY that is a link to another directory inside the sessions dir is refused, naming it', () => {
    const project = path.join(root, 'proj');
    const elsewhere = path.join(project, '.claude', 'amicus_sessions', 'kept');
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'metadata.json'), JSON.stringify({ taskId: 'cafe0002', status: 'complete', model: 'm' }));
    fs.symlinkSync(elsewhere, path.join(project, '.claude', 'amicus_sessions', 'cafe0002'), DIR_LINK);
    expect(() => getSessionDir(project, 'cafe0002')).toThrow(BELOW(path.join('.claude', 'amicus_sessions', 'cafe0002')));
    expect(require('../src/sidecar/read').enumerateSessions(project).map((r) => r.id)).not.toContain('cafe0002');
  });

  test('metadata.json as a directory link to outside the project: getSessionDir refuses, naming it', () => {
    const project = path.join(root, 'proj');
    const sd = path.join(project, '.claude', 'amicus_sessions', 'cafe0005');
    fs.mkdirSync(sd, { recursive: true });
    fs.mkdirSync(path.join(root, 'outside-meta'));
    fs.symlinkSync(path.join(root, 'outside-meta'), path.join(sd, 'metadata.json'), DIR_LINK);
    expect(() => getSessionDir(project, 'cafe0005')).toThrow(BELOW(path.join('.claude', 'amicus_sessions', 'cafe0005', 'metadata.json')));
  });

  test('darwin model: progress.json -> /net/<host>/p is refused as a link, never read or followed', () => {
    const calls = [];
    const links = { '/p/.claude/amicus_sessions/cafe0006/progress.json': '/net/192.0.2.3/p' };
    const dirs = new Set(['/', '/p', '/p/.claude', '/p/.claude/amicus_sessions', '/p/.claude/amicus_sessions/cafe0006']);
    const has = (p) => Object.prototype.hasOwnProperty.call(links, path.posix.resolve(p));
    const io = {
      realpathSync: (p) => { calls.push(['realpath', p]); return path.posix.resolve(p); },
      lstatSync: (p) => { calls.push(['lstat', p]); if (has(p) || dirs.has(path.posix.resolve(p))) { return { isSymbolicLink: () => has(p) }; } throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
      readlinkSync: (p) => { calls.push(['readlink', p]); return links[path.posix.resolve(p)]; },
      readdirSync: (p, o) => { // every directory and link the model holds, listed in its parent
        calls.push(['readdir', p]);
        const names = [...Object.keys(links), ...dirs].filter((k) => k !== '/' && path.posix.dirname(k) === path.posix.resolve(p)).map((k) => path.posix.basename(k));
        return o && o.withFileTypes ? names.map((name) => ({ name, isSymbolicLink: () => has(path.posix.join(p, name)) })) : names;
      },
    };
    const all = installFsTouchSpy(['']);
    let msg;
    try { msg = sessionsPathRefusal('/p', 'cafe0006', { fs: io, platform: 'darwin' }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(msg).toBe(BELOW('.claude/amicus_sessions/cafe0006/progress.json'));
    expect(calls.filter(([op]) => op === 'readlink')).toEqual([]);
    expect(calls.filter(([, p]) => /192\.0\.2\.3/.test(p))).toEqual([]);
  });
});

describe('a link on the way whose target is a network path is refused, naming the entry, with no call on the target', () => {
  function linkUnc(project, rel) {
    fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true });
    fs.symlinkSync('\\\\192.0.2.3\\share\\x', path.join(project, rel), 'junction');
  }
  winOnly.each([
    [path.join('.claude'), WAY('.claude')],
    [path.join('.claude', 'amicus_sessions'), WAY(path.join('.claude', 'amicus_sessions'))],
    [path.join('.claude', 'amicus_sessions', 'cafe0003'), BELOW(path.join('.claude', 'amicus_sessions', 'cafe0003'))],
  ])('%s as a junction to a UNC path', async (rel, message) => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    linkUnc(project, rel);
    const spy = installFsTouchSpy(['192.0.2.3']);
    const realpaths = jest.spyOn(fs, 'realpathSync');
    try {
      expect(() => getSessionDir(project, 'cafe0003')).toThrow(message);
      expect(() => safeSessionDir(project, 'cafe0003')).toThrow(message);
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
      // A directory lists the next component of the link's path (the resolver steps only through a listed one).
      readdirSync: (p) => {
        calls.push(['readdir', p]);
        const below = P.relative(P.resolve(p), P.resolve(linkAt));
        return below && !below.startsWith('..') && !P.isAbsolute(below) ? [{ name: below.split(P.sep)[0], isSymbolicLink: () => isLink(P.join(p, below.split(P.sep)[0])) }] : [];
      },
    };
    const all = installFsTouchSpy(['']);
    let msg;
    try { msg = sessionsPathRefusal(project, 'cafe0003', { fs: io, platform }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(msg).toBe(WAY(P.normalize(rel)));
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

describe('fix wave A: the physical path is the one returned, for readers and for a new session', () => {
  test('sessionsRootIfSafe returns the PHYSICAL sessions dir when .claude is a link to a local directory', () => {
    const project = path.join(root, 'proj');
    const shared = path.join(project, 'shared');
    fs.mkdirSync(project);
    fs.mkdirSync(path.join(shared, 'amicus_sessions'), { recursive: true });
    fs.symlinkSync(shared, path.join(project, '.claude'), DIR_LINK);
    try {
      expect(require('../src/session-manager').sessionsRootIfSafe(project)).toBe(path.join(shared, 'amicus_sessions'));
    } finally { fs.unlinkSync(path.join(project, '.claude')); }
  });

  test('a writer creating a NEW session dir below a followed .claude link creates it at the physical path', () => {
    const project = path.join(root, 'proj');
    const shared = path.join(project, 'shared');
    fs.mkdirSync(project);
    fs.mkdirSync(shared);
    fs.symlinkSync(shared, path.join(project, '.claude'), DIR_LINK);
    try {
      const sd = getSessionDir(project, 'newsess1');
      expect(sd).toBe(path.join(shared, 'amicus_sessions', 'newsess1'));
      fs.mkdirSync(sd, { recursive: true });
      fs.writeFileSync(path.join(sd, 'metadata.json'), '{}');
      expect(fs.existsSync(path.join(shared, 'amicus_sessions', 'newsess1', 'metadata.json'))).toBe(true);
      expect(getSessionDir(project, 'newsess1')).toBe(sd); // the same physical path once it exists
    } finally { fs.unlinkSync(path.join(project, '.claude')); }
  });
});
