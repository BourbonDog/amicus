'use strict';
/**
 * Every read of a file inside a session, wave or council run folder goes through one helper
 * (src/utils/run-file-read.js): a link or a file with another name on disk (a hard link) at the file is not
 * read; the open carries O_NOFOLLOW where the platform has it; the descriptor must be the file that was judged.
 * A refusal reads to the caller as a missing file, and is said once (stderr, the CLI's --json notices, the next
 * MCP tool result). The helper is shown on a model io for Linux, macOS and Windows on every runner; the readers
 * are shown on a REAL tree (tests/helpers/hostile-tree.js :: seedProject) with a hard link to a local decoy
 * (every platform that can make one) and a FILE link to it (listed as skipped where this machine cannot make one).
 * child_process is a recording spy that starts nothing.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { removeTree } = require('./helpers/fs-decoy-spy');
const { seedProject, fileLinks } = require('./helpers/hostile-tree');

jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: refuse('spawn'), spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});

const rfr = () => require('../src/utils/run-file-read');
const SECRET = 'DECOY-SECRET-7';
const NOTICE = /^Notice: a file in a (session|council run) folder \(([^)]+)\) was not read because it is a link or shares its contents with another name on disk/;

const hardLinks = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-cap-'));
  try { fs.writeFileSync(path.join(d, 'f'), ''); fs.linkSync(path.join(d, 'f'), path.join(d, 'g')); return true; } catch { return false; } finally { fs.rmSync(d, { recursive: true, force: true }); }
})();

let err;
beforeEach(() => {
  rfr().resetReadNotices();
  require('../src/utils/process-notices').resetProcessNotices();
  require('../src/mcp-pending-notices').takeMcpNotices();
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => { jest.restoreAllMocks(); });
const noticesSaid = () => err.mock.calls.map((c) => String(c[0])).filter((l) => NOTICE.test(l));

describe('the read helper on a model io (every platform)', () => {
  const C = { O_RDONLY: 0, O_WRONLY: 1, O_CREAT: 0x40, O_TRUNC: 0x200, O_APPEND: 0x400, O_NOFOLLOW: 0x20000 }; // Linux numbers
  const PLAT = { linux: '/p/s1/summary.md', darwin: '/p/s1/summary.md', win32: 'C:\\p\\s1\\summary.md' };
  /** A model io: `lst` and `fst` are the answers of lstat and fstat; every call is recorded. */
  const model = (platform, { lst, fst = lst, openError = null }) => {
    const calls = [];
    const stat = (s) => (s ? { isSymbolicLink: () => !!s.link, isFile: () => !s.link, nlink: s.nlink || 1, dev: 1, ino: s.ino || 5 } : s);
    return { calls, io: {
      platform, constants: C,
      lstatSync: (p) => { calls.push(['lstat', p]); return stat(lst); },
      openSync: (p, flags) => { calls.push(['open', p, flags]); if (openError) { throw Object.assign(new Error(openError), { code: openError }); } return 9; },
      fstatSync: () => { calls.push(['fstat']); return stat(fst); },
      readFileSync: () => { calls.push(['read']); return 'the summary'; },
      closeSync: () => { calls.push(['close']); },
    } };
  };
  const rows = Object.keys(PLAT);
  test.each(rows)('%s: a plain file is read, opened read-only with O_NOFOLLOW where the platform has it', (platform) => {
    const m = model(platform, { lst: {} });
    expect(rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io })).toBe('the summary');
    const open = m.calls.find((c) => c[0] === 'open');
    expect(open[2]).toBe(platform === 'win32' ? 'r' : C.O_RDONLY | C.O_NOFOLLOW);
    expect(m.calls.map((c) => c[0])).toEqual(['lstat', 'open', 'fstat', 'read', 'close']);
  });
  test.each(rows)('%s: a link is refused before any open, as a missing file', (platform) => {
    const m = model(platform, { lst: { link: true } });
    expect(() => rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io })).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    expect(m.calls.map((c) => c[0])).toEqual(['lstat']);
  });
  test.each(rows)('%s: a hard link (two names) is refused before any open', (platform) => {
    const m = model(platform, { lst: { nlink: 2 } });
    expect(() => rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io })).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    expect(m.calls.map((c) => c[0])).toEqual(['lstat']);
  });
  test.each(rows)('%s: a file swapped after the check (another inode at the descriptor) is not read', (platform) => {
    const m = model(platform, { lst: { ino: 5 }, fst: { ino: 6 } });
    expect(() => rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io })).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    expect(m.calls.map((c) => c[0])).toEqual(['lstat', 'open', 'fstat', 'close']);
  });
  test.each(rows)('%s: a second name made after the check is not read', (platform) => {
    const m = model(platform, { lst: {}, fst: { nlink: 2 } });
    expect(() => rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io })).toThrow(expect.objectContaining({ code: 'ENOENT' }));
    expect(m.calls.map((c) => c[0])).not.toContain('read');
  });
  test.each(['linux', 'darwin'])('%s: a link put there after the check (the open answers ELOOP) is refused', (platform) => {
    const m = model(platform, { lst: {}, openError: 'ELOOP' });
    expect(() => rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io })).toThrow(expect.objectContaining({ code: 'ENOENT', linkRefused: true }));
  });
  test('another open error is passed on as it is', () => {
    const m = model('linux', { lst: {}, openError: 'EACCES' });
    expect(() => rfr().readSessionFile(PLAT.linux, 'utf-8', { io: m.io })).toThrow(expect.objectContaining({ code: 'EACCES' }));
  });
  test('readSessionFileIfPresent: null for a refusal, the text for a plain file', () => {
    expect(rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io: model('linux', { lst: { link: true } }).io })).toBeNull();
    expect(rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io: model('linux', { lst: {} }).io })).toBe('the summary');
  });
  test('a refusal is said once per file name: stderr, the --json notices and the next MCP result', () => {
    const io = model('linux', { lst: { link: true } }).io;
    for (let i = 0; i < 3; i++) { rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io }); }
    expect(noticesSaid()).toHaveLength(1);
    expect(noticesSaid()[0]).toMatch(/\(summary\.md\)/);
    expect(require('../src/utils/process-notices').processNotices()).toHaveLength(1);
    expect(require('../src/mcp-pending-notices').takeMcpNotices()).toHaveLength(1);
  });
});

/** Real-tree rows: how a decoy is put in place of `file`. */
const KINDS = [['hard link', hardLinks], ['file link', fileLinks]];
const plantWith = (kind) => (file, decoy) => {
  fs.rmSync(file, { force: true });
  if (kind === 'hard link') { fs.linkSync(decoy, file); } else { fs.symlinkSync(decoy, file, 'file'); }
};

let root; let tree; let decoy;
const setup = () => {
  root = tempRoot('session-readers-');
  tree = seedProject(root);
  decoy = path.join(root, 'decoy', 'secret.txt');
  fs.mkdirSync(path.dirname(decoy), { recursive: true });
  fs.writeFileSync(decoy, `{"model":"${SECRET}","status":"complete","summary":"${SECRET}"}\n`);
};
const teardown = () => removeTree(root);

const s1 = (n) => path.join(tree.sessions, 's1', n);
const asText = (v) => JSON.stringify(v === undefined ? null : v);
const settle = async (fn) => { try { return await fn(); } catch (e) { return { thrown: e.message, code: e.code }; } };
const logged = async (fn) => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try { await settle(fn); return log.mock.calls.map((c) => c.join(' ')).join('\n'); } finally { log.mockRestore(); }
};

/** [label, file to replace, reader, what it gives back when the file is missing, seed (optional: writes the ordinary file first)] */
const READERS = [
  ['MCP amicus_read summary', () => s1('summary.md'),
    () => require('../src/mcp-server').handlers.amicus_read({ taskId: 's1' }, tree.project), /No summary available/],
  ['MCP amicus_read conversation', () => s1('conversation.jsonl'),
    () => require('../src/mcp-server').handlers.amicus_read({ taskId: 's1', mode: 'conversation' }, tree.project), /No conversation recorded/],
  ['MCP amicus_read metadata', () => s1('metadata.json'),
    () => require('../src/mcp-server').handlers.amicus_read({ taskId: 's1', mode: 'metadata' }, tree.project), /ENOENT/],
  ['MCP amicus_read a wave (wave.json)', () => path.join(tree.sessions, 'w2', 'wave.json'),
    () => require('../src/mcp-server').handlers.amicus_read({ taskId: 'w2' }, tree.project), /still running/,
    () => fs.writeFileSync(path.join(tree.sessions, 'w2', 'wave.json'), '{"waveId":"w2"}')],
  ['CLI amicus read (summary)', () => s1('summary.md'),
    () => logged(() => require('../src/sidecar/read-session').readSidecar({ taskId: 's1', project: tree.project })), /No summary available/],
  ['CLI amicus read --conversation', () => s1('conversation.jsonl'),
    () => logged(() => require('../src/sidecar/read-session').readSidecar({ taskId: 's1', conversation: true, project: tree.project })), /No conversation recorded/],
  ['resume: the initial context', () => s1('initial_context.md'),
    () => require('../src/sidecar/resume').loadInitialContext(path.join(tree.sessions, 's1')), /^""$/],
  ['resume: the metadata', () => s1('metadata.json'),
    () => require('../src/sidecar/resume').loadSessionMetadata(path.join(tree.sessions, 's1')), /Session metadata not found/],
  ['continue: the summary', () => s1('summary.md'),
    () => require('../src/sidecar/continue').loadPreviousSession('s1', tree.project).summary, /^""$/],
  ['the run result (amicus status/wait --json)', () => s1('summary.md'),
    () => require('../src/utils/result-schema-rebuild').buildRunResultFromSession(tree.project, 's1').summary, /^null$/],
  ['progress (amicus_status preview)', () => s1('conversation.jsonl'),
    () => require('../src/sidecar/progress').readProgress(path.join(tree.sessions, 's1')).messages, /^0$/,
    () => fs.writeFileSync(s1('conversation.jsonl'), `${JSON.stringify({ role: 'assistant', content: 'x' })}\n`)],
  ['Workspace: run.json', () => path.join(tree.runDir, 'run.json'),
    () => require('../src/workspace/artifact-guard').readRunArtifact(tree.project, 'r1', 'chair-output.md'), /run\.json unreadable/],
  ['Workspace: an artifact', () => path.join(tree.runDir, 'chair-output.md'),
    () => require('../src/workspace/artifact-guard').readRunArtifact(tree.project, 'r1', 'chair-output.md'), /artifact unreadable/],
  ['council run state (run.json)', () => path.join(tree.runDir, 'run.json'),
    () => require('../src/council/run-state').readRun(tree.runDir), /^null$/],
];

const ROWS = READERS.map((r) => (r.length === 5 ? r : [...r, null])); // every row has five cells (jest reads a fifth parameter as a callback otherwise)

describe('the readers, on a real tree', () => {
  beforeEach(setup);
  afterEach(teardown);
  for (const [kind, can] of KINDS) {
    const t = can ? test : test.skip;
    describe(kind, () => {
      t.each(ROWS)('%s: reads as missing, never the decoy, and says so once', async (_label, fileOf, read, missing, seed) => {
        if (seed) { seed(); }
        plantWith(kind)(fileOf(), decoy);
        const got = asText(await settle(read));
        expect(got).not.toContain(SECRET);
        expect(got).toMatch(missing);
        expect(noticesSaid()).toHaveLength(1);
        expect(fs.readFileSync(decoy, 'utf8')).toContain(SECRET); // the decoy is left as it was
      });
    });
  }
  test.each(ROWS)('positive control: %s reads the ordinary file', async (_label, fileOf, read, missing, seed) => {
    if (seed) { seed(); }
    const got = asText(await settle(read));
    expect(got).not.toMatch(missing);
    expect(noticesSaid()).toEqual([]);
  });
});
