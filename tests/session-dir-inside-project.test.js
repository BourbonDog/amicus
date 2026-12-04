'use strict';
/**
 * amicus's sessions folder (`<project>/.claude/amicus_sessions`) lies inside the project. `.claude` and
 * the sessions folder may still be links (session-manager.js :: resolveSessionsPath), but the PHYSICAL
 * sessions folder they lead to must be inside the project's own folder (by its spelling or its real
 * path), as council/run-dir-guard.js requires of a run directory. A link that leads outside is refused,
 * naming the entry, before anything below its target is looked at; every door that goes through
 * resolveSessionsPath (getSessionDir, resolveExistingSessionDir, sessionsRootIfSafe, sessionsPathRefusal,
 * the pointer readers and writers, `amicus list`, amicus_list) sees the refusal.
 *
 * The user's home folder, the store the MCP server falls back to when it has no project
 * (mcp-server.js :: getProjectDir), keeps working when `~/.claude` is a link elsewhere (a dotfiles one).
 *
 * Links here are junctions/symlinks to LOCAL decoy folders under the OS temp dir, or a model filesystem.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { installDecoySpy, snapshot } = require('./helpers/fs-decoy-spy');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { modelFs } = require('./helpers/model-fs');
const sm = require('../src/session-manager');
const runState = require('../src/council/run-state');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const OUTSIDE = (rel) => `The project's ${rel} is a link to a folder outside the project. amicus's sessions folder must be `
  + 'inside the project: replace the link with a real directory, or with a link to a folder inside the project.';

let root;
beforeEach(() => { root = tempRoot('sessdir-inside-'); });
afterEach(() => {
  jest.restoreAllMocks();
  for (const l of [['proj', '.claude'], ['proj', '.claude', 'amicus_sessions'], ['home', '.claude']]) { // links first, never through one
    const p = path.join(root, ...l);
    try { if (fs.lstatSync(p).isSymbolicLink()) { fs.unlinkSync(p); } } catch { /* absent */ }
  }
  fs.rmSync(root, { recursive: true, force: true });
});

/** A decoy store outside the project holding one session and one pointer, as another project's store would. */
function decoyStore() {
  const store = path.join(root, 'other', 'amicus_sessions');
  fs.mkdirSync(path.join(store, 'cafe0001'), { recursive: true });
  fs.writeFileSync(path.join(store, 'cafe0001', 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', status: 'running', model: 'm' }));
  fs.writeFileSync(path.join(store, 'council-ab12.json'), JSON.stringify({ runId: 'ab12', runDir: path.join(root, 'other', 'run') }));
  return store;
}

async function quietly(fn) {
  const spies = [jest.spyOn(process.stdout, 'write').mockImplementation(() => true), jest.spyOn(console, 'log').mockImplementation(() => {})];
  try { return await fn(); } finally { for (const s of spies) { s.mockRestore(); } }
}

describe('a link that leads the sessions folder outside the project is refused, and nothing in its target is touched', () => {
  test.each([
    ['.claude', (store) => path.dirname(store)],
    [path.join('.claude', 'amicus_sessions'), (store) => store],
  ])('%s -> a local folder outside the project', async (linked, targetOf) => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(path.dirname(path.join(project, linked)), { recursive: true });
    const store = decoyStore();
    fs.symlinkSync(targetOf(store), path.join(project, linked), DIR_LINK);
    const watched = path.dirname(store);
    const before = snapshot(watched);
    const spy = installDecoySpy([watched]);
    const seen = {};
    try {
      seen.get = (() => { try { sm.getSessionDir(project, 'cafe0001'); return 'returned'; } catch (e) { return e.message; } })();
      seen.existing = (() => { try { sm.resolveExistingSessionDir(project, 'cafe0001'); return 'returned'; } catch (e) { return e.message; } })();
      seen.refusal = sm.sessionsPathRefusal(project);
      seen.root = sm.sessionsRootIfSafe(project);
      seen.pointers = runState.listPointers(project);
      seen.pointer = runState.readPointer(project, 'ab12');
      seen.write = (() => { try { runState.writePointer(project, 'cd34', path.join(project, 'run')); return 'returned'; } catch (e) { return e.message; } })();
      seen.list = require('../src/sidecar/read').enumerateSessions(project).map((s) => s.id);
      seen.mcp = (await quietly(() => require('../src/mcp-server').handlers.amicus_list({}, project))).content[0].text;
    } finally { spy.uninstall(); }
    const said = OUTSIDE(path.normalize(linked));
    expect(seen).toEqual({ get: said, existing: said, refusal: said, root: null, pointers: [], pointer: null, write: said, list: [],
      mcp: 'No amicus sessions found.' });
    expect(spy.touches).toEqual([]);
    expect(snapshot(watched)).toEqual(before);
  });

  test('model filesystem: a relative `.claude` -> ../../.claude (the home store for a clone two levels down) is refused by its text, never looked at', () => {
    const m = modelFs('linux', {
      '/': 'dir', '/h': 'dir', '/h/.claude': 'dir', '/h/.claude/amicus_sessions': 'dir', '/h/code': 'dir', '/h/code/p': 'dir',
      '/h/code/p/.claude': { link: '../../.claude' },
    });
    const all = installFsTouchSpy(['']);
    let msg;
    try { msg = sm.sessionsPathRefusal('/h/code/p', 'cafe0001', { fs: m.fs, platform: 'linux', memo: null }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(msg).toBe(OUTSIDE('.claude'));
    expect(m.calls.filter(([, p]) => /^\/h\/\.claude/.test(path.posix.resolve(p)) || path.posix.resolve(p) === '/h')).toEqual([]);
  });
});

test("the door checks the resolver's answer too: a physical sessions folder outside the project is refused", () => {
  const project = path.join(root, 'proj');
  fs.mkdirSync(project);
  jest.spyOn(require('../src/utils/fence-resolver'), 'resolvePhysical').mockReturnValue({ ok: true, physical: path.join(root, 'other'), exists: true });
  expect(sm.sessionsPathRefusal(project)).toBe(OUTSIDE(path.join('.claude', 'amicus_sessions')));
});

describe('control: a link to a folder INSIDE the project keeps working', () => {
  test('.claude -> <project>/shared-claude: sessions are read and written at the physical path', async () => {
    const project = path.join(root, 'proj');
    const inner = path.join(project, 'shared-claude');
    fs.mkdirSync(inner, { recursive: true });
    fs.symlinkSync(inner, path.join(project, '.claude'), DIR_LINK);
    const spy = installDecoySpy([inner], { refuse: false, textBelow: [path.join(project, '.claude')] });
    let sd;
    try {
      sd = sm.getSessionDir(project, 'cafe0007');
      fs.mkdirSync(sd, { recursive: true });
      fs.writeFileSync(path.join(sd, 'metadata.json'), JSON.stringify({ taskId: 'cafe0007', status: 'complete', model: 'm' }));
    } finally { spy.uninstall(); }
    expect(sd).toBe(path.join(inner, 'amicus_sessions', 'cafe0007'));
    expect(spy.touches.length).toBeGreaterThan(0);
    expect(spy.below).toEqual([]);
    expect(sm.sessionsPathRefusal(project)).toBeNull();
    expect(sm.sessionsRootIfSafe(project)).toBe(path.join(inner, 'amicus_sessions'));
    expect(require('../src/sidecar/read').enumerateSessions(project).map((s) => s.id)).toEqual(['cafe0007']);
  });

  test('a plain project: unchanged', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    expect(sm.getSessionDir(project, 'cafe0008')).toBe(path.join(project, '.claude', 'amicus_sessions', 'cafe0008'));
  });
});

describe("the MCP server's home fallback store keeps working", () => {
  // mcp-server.js :: getProjectDir falls back to canonicalProjectPath(os.homedir()): the store is
  // `<home>/.claude/amicus_sessions`, addressed with that forward-slash spelling.
  const homeSpelling = (home) => require('../src/utils/project-path').canonicalProjectPath(home);

  test('a plain ~/.claude', async () => {
    const home = path.join(root, 'home');
    fs.mkdirSync(home);
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    const sd = sm.getSessionDir(homeSpelling(home), 'cafe0009');
    expect(path.resolve(sd)).toBe(path.join(home, '.claude', 'amicus_sessions', 'cafe0009'));
  });

  test('~/.claude as a link to a folder outside home (a dotfiles one): followed, as before', async () => {
    const home = path.join(root, 'home');
    const dot = path.join(root, 'dotfiles', 'claude');
    fs.mkdirSync(home);
    fs.mkdirSync(dot, { recursive: true });
    fs.symlinkSync(dot, path.join(home, '.claude'), DIR_LINK);
    jest.spyOn(os, 'homedir').mockReturnValue(home);
    const sd = sm.getSessionDir(homeSpelling(home), 'cafe000a');
    expect(sd).toBe(path.join(dot, 'amicus_sessions', 'cafe000a'));
    fs.mkdirSync(sd, { recursive: true });
    fs.writeFileSync(path.join(sd, 'metadata.json'), JSON.stringify({ taskId: 'cafe000a', status: 'complete', model: 'm' }));
    const text = (await quietly(() => require('../src/mcp-server').handlers.amicus_list({}, homeSpelling(home)))).content[0].text;
    expect(text).toMatch(/cafe000a/);
    expect(sm.sessionsPathRefusal(homeSpelling(home))).toBeNull();
  });
});
