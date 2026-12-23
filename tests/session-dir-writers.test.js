'use strict';
/**
 * Every write, append or descriptor amicus opens inside an existing SESSION directory (a solo session, a
 * wave, a leg) goes through the link-refusing write helper the run-dir writers use
 * (src/utils/run-file-write.js): the file is lstat'ed first, a link or a file with another name on disk (a
 * hard link) is refused, naming it, and the open carries O_NOFOLLOW where the platform has it. The MCP
 * server's child log (`debug.log`, mcp-server.js :: spawnSidecarProcess) is a descriptor: a refused one
 * does not stop the child, which starts without a log file, and the refusal is shown once in the tool
 * result as one sanitized line.
 *
 * Real temp trees with LOCAL junctions / directory links to LOCAL decoys; FILE links only where this
 * machine can make one (listed as skipped by name otherwise), and a model filesystem for all three
 * platforms. child_process is a recording spy that starts nothing.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { snapshot, removeTree } = require('./helpers/fs-decoy-spy');
const { modelFs } = require('./helpers/model-fs');
const { fileLinks, DIR_LINK } = require('./helpers/hostile-tree');

const mockSpawns = [];
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn((cmd, argv, opts) => {
      mockSpawns.push({ cmd, argv, stdio: opts && opts.stdio });
      return { pid: undefined, unref: () => {}, on: () => {}, once: () => {} };
    }),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});

const hardLinks = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-cap-'));
  try { fs.writeFileSync(path.join(d, 'f'), ''); fs.linkSync(path.join(d, 'f'), path.join(d, 'g')); return true; } catch { return false; } finally { fs.rmSync(d, { recursive: true, force: true }); }
})();

let root; let dir; let decoy;
beforeEach(() => {
  mockSpawns.length = 0;
  root = tempRoot('sess-writers-');
  dir = path.join(root, 'proj', '.claude', 'amicus_sessions', 's1');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(decoy);
  fs.writeFileSync(path.join(decoy, 'target.txt'), 'decoy');
});
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

/** Plant `kind` at dir/name: a directory link to the decoy, a file link to its target.txt, or a hard link to it. */
function plant(name, kind) {
  const at = path.join(dir, name);
  if (kind === 'dir link') { fs.symlinkSync(decoy, at, DIR_LINK); }
  if (kind === 'file link') { fs.symlinkSync(path.join(decoy, 'target.txt'), at, 'file'); }
  if (kind === 'hard link') { fs.linkSync(path.join(decoy, 'target.txt'), at); }
  return at;
}
const KINDS = ['dir link', ['file link', fileLinks], ['hard link', hardLinks]].map((k) => (Array.isArray(k) ? k : [k, true]));
const buildable = KINDS.filter(([, ok]) => ok).map(([k]) => k);
const unbuildable = KINDS.filter(([, ok]) => !ok).map(([k]) => k);
const LINK = /is a link inside amicus's sessions directory, where amicus creates no links and follows none|shared with another name on disk \(a hard link\)/;

const rfw = () => require('../src/utils/run-file-write');
const WRITES = [
  ['writeSessionFile', (f) => rfw().writeSessionFile(f, 'x', { mode: 0o600 })],
  ['appendSessionFile', (f) => rfw().appendSessionFile(f, 'x\n', { mode: 0o600 })],
  ['openRunFileForWrite (w)', (f) => fs.closeSync(rfw().openRunFileForWrite(f, 'w', 'sessions'))],
  ['openRunFileForWrite (a)', (f) => fs.closeSync(rfw().openRunFileForWrite(f, 'a', 'sessions'))],
];

describe('the session-file write helper refuses a link at the file, naming it, and leaves the target as it was', () => {
  const rows = [];
  for (const [label, write] of WRITES) { for (const kind of buildable) { rows.push([label, kind, write]); } }
  test.each(rows)('%s: %s', (_label, kind, write) => {
    const at = plant('debug.log', kind);
    const before = snapshot(decoy);
    let threw = null;
    try { write(at); } catch (e) { threw = e; }
    expect(snapshot(decoy)).toEqual(before);
    expect(threw && threw.message).toMatch(LINK);
    expect(threw.message).toContain('debug.log');
  });
  test.each(WRITES)('control: %s writes a missing file, and an existing plain one', (_label, write) => {
    const at = path.join(dir, 'debug.log');
    write(at);
    expect(fs.existsSync(at)).toBe(true);
    write(at);
    expect(fs.lstatSync(at).isFile()).toBe(true);
  });
  if (unbuildable.length) {
    describe('a link this machine cannot make (FILE link: needs symlink privilege; hard link: unsupported volume)', () => {
      test.skip.each(unbuildable)('%s', () => {});
    });
  }
});

describe('the session-file write helper on a model filesystem (every platform): a link is refused before any open', () => {
  const PLATFORMS = { win32: ['C:\\p\\s1', path.win32], darwin: ['/p/s1', path.posix], linux: ['/p/s1', path.posix] };
  const io = (m, calls) => ({
    lstatSync: m.fs.lstatSync,
    openSync: (...a) => { calls.push(['open', ...a]); return 7; },
    writeFileSync: (...a) => { calls.push(['write', ...a]); },
    appendFileSync: (...a) => { calls.push(['append', ...a]); },
  });
  const CALLS = [
    ['writeSessionFile', (f, o) => rfw().writeSessionFile(f, 'x', {}, o)],
    ['appendSessionFile', (f, o) => rfw().appendSessionFile(f, 'x', {}, o)],
    ['openRunFileForWrite', (f, o) => rfw().openRunFileForWrite(f, 'w', 'sessions', o)],
  ];
  const rows = [];
  for (const [label, call] of CALLS) { for (const platform of Object.keys(PLATFORMS)) { rows.push([label, platform, call]); } }
  test.each(rows)('%s on %s', (_label, platform, call) => {
    const [d, P] = PLATFORMS[platform];
    const file = P.join(d, 'conversation.jsonl');
    const m = modelFs(platform, { [d]: 'dir', [file]: { link: P.join(d, '..', '..', 'elsewhere') } });
    const calls = [];
    expect(() => call(file, io(m, calls))).toThrow(LINK);
    expect(calls).toEqual([]);
  });
  test.each(rows)('control: %s on %s opens a plain file', (_label, platform, call) => {
    const [d, P] = PLATFORMS[platform];
    const file = P.join(d, 'conversation.jsonl');
    const m = modelFs(platform, { [d]: 'dir', [file]: 'file' });
    const calls = [];
    call(file, io(m, calls));
    expect(calls).toHaveLength(1);
  });
});

describe('MCP amicus_resume into an existing session: debug.log', () => {
  const project = () => path.join(root, 'proj');
  beforeEach(() => {
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 's1', status: 'complete', model: 'm', createdAt: '2026-12-03T00:00:00.000Z' }));
  });
  // A link in the session dir is already refused by the session door (session-manager.js :: resolveSessionsPath
  // lists it); a hard link is a regular file there, so the log's own open is what refuses it.
  test.each(buildable.filter((k) => k !== 'hard link'))('a %s at debug.log: refused at the session door, nothing started', async (kind) => {
    plant('debug.log', kind);
    const before = snapshot(decoy);
    let threw = null;
    try { await require('../src/mcp-server').handlers.amicus_resume({ taskId: 's1' }, project(), null); } catch (e) { threw = e; }
    expect(snapshot(decoy)).toEqual(before);
    expect(threw && threw.message).toMatch(LINK);
    expect(mockSpawns).toEqual([]);
  });
  test.each(buildable.filter((k) => k === 'hard link'))('a %s at debug.log: the child still starts, without a log file, and the result says why once', async (kind) => {
    plant('debug.log', kind);
    const before = snapshot(decoy);
    const res = await require('../src/mcp-server').handlers.amicus_resume({ taskId: 's1' }, project(), null);
    expect(snapshot(decoy)).toEqual(before);
    expect(res.isError).toBeFalsy();
    expect(mockSpawns).toHaveLength(1);
    expect(mockSpawns[0].stdio[2]).toBe('ignore');
    const lines = res.content.map((c) => c.text).filter((t) => /debug\.log/.test(t));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(LINK);
    expect(lines[0]).toMatch(/started without a log file/);
    expect(lines[0].includes('\n')).toBe(false);
  });
  test('a launch that cannot start (no default project folder: every source a filesystem root) leaves no log descriptor open', async () => {
    const os = require('os');
    const volume = path.parse(root).root;
    const saved = { dir: process.env.AMICUS_PROJECT_DIR, cwd: process.cwd };
    delete process.env.AMICUS_PROJECT_DIR;
    jest.spyOn(os, 'homedir').mockReturnValue(volume);
    const opened = []; const closed = [];
    const realOpen = fs.openSync; const realClose = fs.closeSync;
    jest.spyOn(fs, 'openSync').mockImplementation((p, ...r) => { const fd = realOpen.call(fs, p, ...r); if (String(p).endsWith('debug.log')) { opened.push(fd); } return fd; });
    jest.spyOn(fs, 'closeSync').mockImplementation((fd) => { closed.push(fd); return realClose.call(fs, fd); });
    process.cwd = () => volume;
    let res;
    try { res = await require('../src/mcp-server').handlers.amicus_resume({ taskId: 's1' }, project(), null); } catch (e) { res = { thrown: e.message }; } finally {
      process.cwd = saved.cwd;
      if (saved.dir !== undefined) { process.env.AMICUS_PROJECT_DIR = saved.dir; }
    }
    expect(JSON.stringify(res)).toMatch(/no project folder to use/);
    expect(mockSpawns).toEqual([]);
    expect(opened.filter((fd) => !closed.includes(fd))).toEqual([]);
  });
  test('control: a plain session dir gives the child a log descriptor, and the result names no log', async () => {
    const res = await require('../src/mcp-server').handlers.amicus_resume({ taskId: 's1' }, project(), null);
    expect(res.isError).toBeFalsy();
    expect(typeof mockSpawns[0].stdio[2]).toBe('number');
    expect(res.content.map((c) => c.text).filter((t) => /debug\.log/.test(t))).toEqual([]);
    expect(fs.lstatSync(path.join(dir, 'debug.log')).isFile()).toBe(true);
  });
});

describe('the child log opener (mcp-debug-log.js), for a link planted after the session door looked', () => {
  test.each(buildable)('a %s at debug.log: no descriptor, one sanitized notice line naming it', (kind) => {
    plant('debug.log', kind);
    const before = snapshot(decoy);
    const r = require('../src/mcp-debug-log').openDebugLog(dir);
    expect(snapshot(decoy)).toEqual(before);
    expect(r.fd).toBe('ignore');
    expect(r.notice).toMatch(LINK);
    expect(r.notice.startsWith('Notice: this run started without a log file (debug.log was not opened): ')).toBe(true);
    expect(/[\r\n]/.test(r.notice)).toBe(false);
  });
  test('control: a plain session dir gives a descriptor and no notice', () => {
    const r = require('../src/mcp-debug-log').openDebugLog(dir);
    expect(typeof r.fd).toBe('number');
    fs.closeSync(r.fd);
    expect(r.notice).toBeNull();
  });
});

describe('the atomic writers (temp file + rename) replace a link at the target and never write through it', () => {
  test.each(buildable.filter((k) => k !== 'hard link'))('a %s at metadata.json', (kind) => {
    const at = plant('metadata.json', kind);
    const before = snapshot(decoy);
    try { require('../src/utils/atomic-write').writeFileAtomic(at, '{}'); } catch { /* a rename onto a directory link fails: nothing written */ }
    expect(snapshot(decoy)).toEqual(before);
    expect(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });
});

describe('the session lock: an existing lock file that is a link is refused, never read through or replaced', () => {
  test.each(buildable)('a %s at session.lock', (kind) => {
    plant('session.lock', kind);
    const before = snapshot(decoy);
    expect(() => require('../src/utils/session-lock').acquireLock(dir, 'headless')).toThrow(LINK);
    expect(snapshot(decoy)).toEqual(before);
  });
  test('control: a fresh lock is created, and a second acquire is refused as active', () => {
    const { acquireLock, releaseLock } = require('../src/utils/session-lock');
    acquireLock(dir, 'headless');
    expect(() => acquireLock(dir, 'headless')).toThrow(/Session already active/);
    releaseLock(dir); // stops its refresh timer
  });
});

describe('the session writers write through the helper', () => {
  test.each(buildable)('logMessage (conversation.jsonl): a %s is refused', (kind) => {
    plant('conversation.jsonl', kind);
    const before = snapshot(decoy);
    expect(() => require('../src/sidecar/conversation-mirror').logMessage(path.join(dir, 'conversation.jsonl'), { role: 'user' })).toThrow(LINK);
    expect(snapshot(decoy)).toEqual(before);
  });
  test.each(buildable)('saveInitialContext (initial_context.md): a %s is refused', (kind) => {
    plant('initial_context.md', kind);
    const before = snapshot(decoy);
    expect(() => require('../src/sidecar/session-utils').saveInitialContext(dir, 'sys', 'user')).toThrow(LINK);
    expect(snapshot(decoy)).toEqual(before);
  });
  test.each(buildable)('finalizeSession (summary.md): a %s is refused', (kind) => {
    plant('summary.md', kind);
    const before = snapshot(decoy);
    const meta = { taskId: 's1', createdAt: '2026-12-03T00:00:00.000Z' };
    expect(() => require('../src/sidecar/session-utils').finalizeSession(dir, 'sum', path.join(root, 'proj'), meta, { status: 'complete' })).toThrow(LINK);
    expect(snapshot(decoy)).toEqual(before);
  });
  test.each(buildable)('finalizeHeadlessResult on an error (summary.md): a %s is refused', (kind) => {
    plant('summary.md', kind);
    const before = snapshot(decoy);
    expect(() => require('../src/sidecar/session-finalize').finalizeHeadlessResult(dir, { error: 'e', summary: '' }, path.join(root, 'proj'), { taskId: 's1' })).toThrow(LINK);
    expect(snapshot(decoy)).toEqual(before);
  });
  test.each(buildable)('idleBackstopTeardown (summary.md): a %s is not written through', (kind) => {
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 's1', status: 'running' }));
    plant('summary.md', kind);
    const before = snapshot(decoy);
    require('../src/utils/session-abort').idleBackstopTeardown(dir, null, true);
    expect(snapshot(decoy)).toEqual(before);
  });
});

describe('MCP amicus_council_run: a child log that was not opened is said once in the result', () => {
  const run = async (child) => {
    const project = path.join(root, 'proj');
    const briefingFile = path.join(root, 'brief-in.md');
    fs.writeFileSync(briefingFile, 'Review this.');
    return require('../src/mcp-council-run').handleCouncilRunTool({ briefingFile, models: ['gemini', 'gpt', 'qwen'], outDir: 'cr1' }, project, {
      spawnFn: () => child, clientName: 'cowork', autoOpen: { decide: () => ({ open: false, reason: 'test' }), launch: () => ({ launched: false }) },
    });
  };
  test('the notice the spawn stamped is one text block', async () => {
    const res = await run({ pid: undefined, logNotice: 'Notice: this run started without a log file (debug.log was not opened): x' });
    expect(res.isError).toBeFalsy();
    expect(res.content.filter((c) => /debug\.log/.test(c.text))).toHaveLength(1);
  });
  test('control: no notice, no block', async () => {
    const res = await run({ pid: undefined });
    expect(res.content.filter((c) => /debug\.log/.test(c.text))).toEqual([]);
  });
});
