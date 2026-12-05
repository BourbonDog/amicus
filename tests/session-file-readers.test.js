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
const { simulateFileLink, watchReads } = require('./helpers/simulated-link');

jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: refuse('spawn'), spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});

const rfr = () => require('../src/utils/run-file-read');
const SECRET = 'DECOY-SECRET-7';
const NOTICE = /^Notice: a file in a (session|council run) folder \(([^)]+)\) was not read because it (is a link|shares its contents with another name on disk \(a hard link\)|is not a regular file)/;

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
  const C = { O_RDONLY: 0, O_WRONLY: 1, O_CREAT: 0x40, O_TRUNC: 0x200, O_APPEND: 0x400, O_NONBLOCK: 0x800, O_NOFOLLOW: 0x20000 }; // Linux numbers
  const PLAT = { linux: '/p/s1/summary.md', darwin: '/p/s1/summary.md', win32: 'C:\\p\\s1\\summary.md' };
  /**
   * A model io. `lst` and `fst` are the answers of lstat and fstat: one answer, or a list taken one per call (the
   * last one repeats). An answer: {link?, nlink?, ino?, type?: 'file'|'fifo'|'dir'|'socket'}. Every call is recorded.
   */
  const model = (platform, { lst, fst = lst, openError = null }) => {
    const calls = [];
    const seq = (v) => { const list = Array.isArray(v) ? v.slice() : [v]; return () => (list.length > 1 ? list.shift() : list[0]); };
    const nextL = seq(lst); const nextF = seq(fst);
    const stat = (s) => (s ? {
      isSymbolicLink: () => !!s.link, isFile: () => !s.link && (s.type || 'file') === 'file', isFIFO: () => s.type === 'fifo',
      isDirectory: () => s.type === 'dir', nlink: s.nlink || 1, dev: 1, ino: s.ino || 5,
    } : s);
    return { calls, io: {
      platform, constants: C,
      lstatSync: (p) => { calls.push(['lstat', p]); return stat(nextL()); },
      openSync: (p, flags) => { calls.push(['open', p, flags]); if (openError) { throw Object.assign(new Error(openError), { code: openError }); } return 9; },
      fstatSync: () => { calls.push(['fstat']); return stat(nextF()); },
      readFileSync: () => { calls.push(['read']); return 'the summary'; },
      closeSync: () => { calls.push(['close']); },
    } };
  };
  const rows = Object.keys(PLAT);
  const read = (platform, m) => () => rfr().readSessionFile(PLAT[platform], 'utf-8', { io: m.io });
  const kinds = (m) => m.calls.map((c) => c[0]);
  test.each(rows)('%s: a plain file is read, opened read-only with O_NOFOLLOW and O_NONBLOCK where the platform has them', (platform) => {
    const m = model(platform, { lst: {} });
    expect(read(platform, m)()).toBe('the summary');
    const open = m.calls.find((c) => c[0] === 'open');
    expect(open[2]).toBe(platform === 'win32' ? 'r' : C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
    expect(kinds(m)).toEqual(['lstat', 'open', 'fstat', 'read', 'close']);
    expect(noticesSaid()).toEqual([]);
  });
  test.each(rows)('%s: a link is refused before any open, as a missing file', (platform) => {
    const m = model(platform, { lst: { link: true } });
    expect(read(platform, m)).toThrow(expect.objectContaining({ code: 'ENOENT', linkRefused: true, reason: 'link' }));
    expect(kinds(m)).toEqual(['lstat']);
  });
  test.each(rows)('%s: a hard link (two names) is refused before any open', (platform) => {
    const m = model(platform, { lst: { nlink: 2 } });
    expect(read(platform, m)).toThrow(expect.objectContaining({ code: 'ENOENT', linkRefused: true, reason: 'hard-link' }));
    expect(kinds(m)).toEqual(['lstat']);
  });
  test.each([
    ...rows.map((p) => [p, 'fifo']), ['linux', 'socket'], ['darwin', 'dir'], ['win32', 'dir'],
  ])('%s: a %s at the name is not a regular file and is refused without opening it', (platform, type) => {
    const m = model(platform, { lst: { type } });
    expect(read(platform, m)).toThrow(expect.objectContaining({ code: 'ENOENT', linkRefused: true, reason: 'not-file' }));
    expect(kinds(m)).toEqual(['lstat']);
    expect(noticesSaid()).toHaveLength(1);
  });
  test.each(rows)('%s: a file replaced once by a rename (a new inode, plain, one name) is read on the next attempt, with no notice', (platform) => {
    const m = model(platform, { lst: [{ ino: 5 }, { ino: 6 }], fst: [{ ino: 6 }, { ino: 6 }] });
    expect(read(platform, m)()).toBe('the summary');
    expect(kinds(m)).toEqual(['lstat', 'open', 'fstat', 'close', 'lstat', 'open', 'fstat', 'read', 'close']);
    expect(noticesSaid()).toEqual([]);
  });
  test.each(rows)('%s: a file that keeps changing is "could not be read consistently", not a refusal, after READ_ATTEMPTS tries', (platform) => {
    let ino = 10;
    const m = model(platform, { lst: {}, fst: {} });
    const lstat = m.io.lstatSync; const fstat = m.io.fstatSync;
    m.io.lstatSync = (p) => ({ ...lstat(p), ino: ino++ });
    m.io.fstatSync = (fd) => ({ ...fstat(fd), ino: ino++ });
    let thrown;
    try { read(platform, m)(); } catch (e) { thrown = e; }
    expect(thrown).toEqual(expect.objectContaining({ code: 'EAGAIN', inconsistent: true }));
    expect(thrown.linkRefused).toBeUndefined();
    expect(kinds(m).filter((k) => k === 'lstat')).toHaveLength(rfr().READ_ATTEMPTS);
    expect(kinds(m)).not.toContain('read');
    expect(noticesSaid()).toEqual([]);
  });
  test.each(rows)('%s: a second name made after the check is refused on the next attempt (the lstat then sees it)', (platform) => {
    const m = model(platform, { lst: [{}, { nlink: 2 }], fst: { nlink: 2 } });
    expect(read(platform, m)).toThrow(expect.objectContaining({ reason: 'hard-link' }));
    expect(kinds(m)).not.toContain('read');
  });
  test.each(['linux', 'darwin'])('%s: a FIFO swapped in after the check opens without blocking and is then refused', (platform) => {
    const m = model(platform, { lst: [{}, { type: 'fifo' }], fst: { type: 'fifo' } });
    expect(read(platform, m)).toThrow(expect.objectContaining({ reason: 'not-file' }));
    expect(m.calls.find((c) => c[0] === 'open')[2] & C.O_NONBLOCK).toBe(C.O_NONBLOCK); // eslint-disable-line no-bitwise
    expect(kinds(m)).not.toContain('read');
  });
  test.each(['linux', 'darwin'])('%s: a link put there after the check (the open answers ELOOP) is refused', (platform) => {
    const m = model(platform, { lst: {}, openError: 'ELOOP' });
    expect(read(platform, m)).toThrow(expect.objectContaining({ code: 'ENOENT', linkRefused: true, reason: 'link' }));
  });
  test('another open error is passed on as it is', () => {
    const m = model('linux', { lst: {}, openError: 'EACCES' });
    expect(read('linux', m)).toThrow(expect.objectContaining({ code: 'EACCES' }));
  });
  test('readSessionFileIfPresent: null for a refusal, the text for a plain file; "inconsistent" is passed on', () => {
    expect(rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io: model('linux', { lst: { link: true } }).io })).toBeNull();
    expect(rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io: model('linux', { lst: {} }).io })).toBe('the summary');
    expect(() => rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io: model('linux', { lst: { ino: 1 }, fst: { ino: 2 } }).io }))
      .toThrow(expect.objectContaining({ inconsistent: true }));
  });
  test('readRecordForWrite: null only for a missing file; a refusal or an inconsistent read is an error, never an empty record', () => {
    const missing = model('linux', { lst: {} });
    missing.io.lstatSync = () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };
    expect(rfr().readRecordForWrite(PLAT.linux, { io: missing.io })).toBeNull();
    expect(rfr().readRecordForWrite(PLAT.linux, { io: model('linux', { lst: {} }).io })).toBe('the summary');
    expect(() => rfr().readRecordForWrite(PLAT.linux, { io: model('linux', { lst: { link: true } }).io }))
      .toThrow(/summary\.md .*not update/);
    expect(() => rfr().readRecordForWrite(PLAT.linux, { io: model('linux', { lst: { ino: 1 }, fst: { ino: 2 } }).io }))
      .toThrow(expect.objectContaining({ inconsistent: true }));
  });
  test('a refusal is said once per file path and reason: stderr, the --json notices and the next MCP result', () => {
    const io = model('linux', { lst: { link: true } }).io;
    for (let i = 0; i < 3; i++) { rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io }); }
    expect(noticesSaid()).toHaveLength(1);
    expect(noticesSaid()[0]).toMatch(/\(summary\.md\) was not read because it is a link/);
    expect(require('../src/utils/process-notices').processNotices()).toHaveLength(1);
    expect(require('../src/mcp-pending-notices').takeMcpNotices()).toHaveLength(1);
    rfr().readSessionFileIfPresent('/p/s2/summary.md', 'utf-8', { io }); // the same name in another session: said again
    rfr().readSessionFileIfPresent(PLAT.linux, 'utf-8', { io: model('linux', { lst: { nlink: 2 } }).io }); // another reason: said
    expect(noticesSaid()).toHaveLength(3);
  });
  test('the remembered refusals are capped: past NOTED_MAX the oldest is forgotten and said again', () => {
    const io = model('linux', { lst: { link: true } }).io;
    const at = (i) => `/p/s${i}/summary.md`;
    for (let i = 0; i <= rfr().NOTED_MAX; i++) { rfr().readSessionFileIfPresent(at(i), 'utf-8', { io }); }
    const before = noticesSaid().length;
    expect(before).toBe(rfr().NOTED_MAX + 1);
    rfr().readSessionFileIfPresent(at(rfr().NOTED_MAX), 'utf-8', { io }); // still remembered: not said
    rfr().readSessionFileIfPresent(at(0), 'utf-8', { io }); // forgotten at the cap: said again
    expect(noticesSaid().length).toBe(before + 1);
  });
});

/**
 * Real-tree rows: how a decoy is put in place of `file`. A real FILE link needs the symlink privilege on Windows;
 * the simulated one (tests/helpers/simulated-link.js) answers lstat, the parent's listing and readlink as a link
 * does, on every machine, so the link rows run here too. Each returns the recorder of opens and reads of `file`.
 */
const KINDS = [['hard link', hardLinks], ['file link', fileLinks], ['file link (simulated)', true]];
const plantWith = (kind) => (file, decoy) => {
  if (kind === 'file link (simulated)') { return simulateFileLink(file, decoy); }
  fs.rmSync(file, { force: true });
  if (kind === 'hard link') { fs.linkSync(decoy, file); } else { fs.symlinkSync(decoy, file, 'file'); }
  return watchReads(file);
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
/** What a CLI reader prints, and what it throws (the CLI prints that as its error): both are what the user sees. */
const logged = async (fn) => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const r = await settle(fn);
    const printed = log.mock.calls.map((c) => c.join(' ')).join('\n');
    return r && r.thrown !== undefined ? { printed, thrown: r.thrown } : printed;
  } finally { log.mockRestore(); }
};

/** The sessions door's own refusal of a link in a session folder (session-manager.js :: resolveSessionsPath). */
const SESSION_DOOR = /"thrown":"The project's \.claude[\\/]+amicus_sessions[\\/]+\w+[\\/]+[\w.]+ is a link inside amicus's sessions directory, where amicus creates no links and follows none\. Replace it with the real file or directory\."/;
/** The run-dir fence's own refusal of a link in a run folder (utils/path-fence.js :: fenceRunDir). */
const RUN_DOOR = /run directory holds a link \([\w.-]+\), which amicus does not follow inside a run directory: replace it with the real file or directory/;

const CONV_LINE = `${JSON.stringify({ role: 'assistant', content: 'hello conversation' })}\n`;
const seedConv = () => fs.writeFileSync(s1('conversation.jsonl'), CONV_LINE);

/**
 * Each reader: the file it reads, the reader, what it gives back when the file is missing (`missing`), what it gives
 * back for the ordinary file (`present`: the positive control asserts it), and an optional seed of the ordinary file.
 * `door`: the reader reaches its folder through a door that sweeps the folder for links (the sessions door, the run-dir
 * fence), so a LINK there is refused by that door, loudly, with its own sentence, before any read; a hard link is not a
 * link to that sweep and reaches the read helper (reads as missing, one notice). A reader with no `door` is handed
 * its folder; the read helper answers both (reads as missing, one notice).
 */
const READERS = [
  { label: 'MCP amicus_read summary', door: SESSION_DOOR, file: () => s1('summary.md'), missing: /No summary available/, present: /the summary/,
    read: () => require('../src/mcp-server').handlers.amicus_read({ taskId: 's1' }, tree.project) },
  { label: 'MCP amicus_read conversation', door: SESSION_DOOR, file: () => s1('conversation.jsonl'), missing: /No conversation recorded/, present: /hello conversation/,
    seed: seedConv, read: () => require('../src/mcp-server').handlers.amicus_read({ taskId: 's1', mode: 'conversation' }, tree.project) },
  { label: 'MCP amicus_read metadata', door: SESSION_DOOR, file: () => s1('metadata.json'), missing: /ENOENT/, present: /Plan/,
    read: () => require('../src/mcp-server').handlers.amicus_read({ taskId: 's1', mode: 'metadata' }, tree.project) },
  { label: 'MCP amicus_read a wave (wave.json)', door: SESSION_DOOR, file: () => path.join(tree.sessions, 'w2', 'wave.json'), missing: /still running/, present: /waveId/,
    seed: () => fs.writeFileSync(path.join(tree.sessions, 'w2', 'wave.json'), '{"waveId":"w2"}'),
    read: () => require('../src/mcp-server').handlers.amicus_read({ taskId: 'w2' }, tree.project) },
  { label: 'CLI amicus read (summary)', door: SESSION_DOOR, file: () => s1('summary.md'), missing: /No summary available/, present: /the summary/,
    read: () => logged(() => require('../src/sidecar/read-session').readSidecar({ taskId: 's1', project: tree.project })) },
  { label: 'CLI amicus read --conversation', door: SESSION_DOOR, file: () => s1('conversation.jsonl'), missing: /No conversation recorded/, present: /hello conversation/,
    seed: seedConv, read: () => logged(() => require('../src/sidecar/read-session').readSidecar({ taskId: 's1', conversation: true, project: tree.project })) },
  { label: 'resume: the initial context', file: () => s1('initial_context.md'), missing: /^""$/, present: /the context/,
    read: () => require('../src/sidecar/resume').loadInitialContext(path.join(tree.sessions, 's1')) },
  { label: 'resume: the metadata', file: () => s1('metadata.json'), missing: /Session metadata not found/, present: /"agent":"Plan"/,
    read: () => require('../src/sidecar/resume').loadSessionMetadata(path.join(tree.sessions, 's1')) },
  { label: 'continue: the summary', door: SESSION_DOOR, file: () => s1('summary.md'), missing: /^""$/, present: /^"the summary"$/,
    read: () => require('../src/sidecar/continue').loadPreviousSession('s1', tree.project).summary },
  { label: 'the run result (amicus status/wait --json)', door: SESSION_DOOR, file: () => s1('summary.md'), missing: /^null$/, present: /^"the summary"$/,
    read: () => require('../src/utils/result-schema-rebuild').buildRunResultFromSession(tree.project, 's1').summary },
  { label: 'progress (amicus_status preview)', file: () => s1('conversation.jsonl'), missing: /^0$/, present: /^1$/,
    seed: seedConv, read: () => require('../src/sidecar/progress').readProgress(path.join(tree.sessions, 's1')).messages },
  { label: 'Workspace: run.json', door: RUN_DOOR, file: () => path.join(tree.runDir, 'run.json'), missing: /run\.json unreadable/, present: /the chair/,
    read: () => require('../src/workspace/artifact-guard').readRunArtifact(tree.project, 'r1', 'chair-output.md') },
  { label: 'Workspace: an artifact', door: RUN_DOOR, file: () => path.join(tree.runDir, 'chair-output.md'), missing: /not read: it is a link, a hard link or not a regular file/, present: /the chair/,
    read: () => require('../src/workspace/artifact-guard').readRunArtifact(tree.project, 'r1', 'chair-output.md') },
  { label: 'council run state (run.json)', file: () => path.join(tree.runDir, 'run.json'), missing: /^null$/, present: /"runId":"r1"/,
    read: () => require('../src/council/run-state').readRun(tree.runDir) },
  { label: 'Workspace: the run detail (verdict.json)', door: RUN_DOOR, file: () => path.join(tree.runDir, 'verdict.json'),
    missing: /not read: it is a link, a hard link or not a regular file/, present: /"overallVerdict":"pass"/,
    read: () => require('../src/workspace/run-detail').getRunDetail(tree.project, 'r1') },
  { label: 'amicus watch: the events stream (events.jsonl)', file: () => path.join(tree.runDir, 'events.jsonl'), missing: /^\[\]$/, present: /"event":"stage-start"/,
    seed: () => fs.writeFileSync(path.join(tree.runDir, 'events.jsonl'), `${JSON.stringify({ event: 'stage-start', ts: '2026-12-03T00:00:00.000Z' })}\n`),
    read: () => require('../src/observe/events').createEventTail(path.join(tree.runDir, 'events.jsonl'), 'run').poll(), kind: 'council run' },
];
const ROWS = READERS.map((r) => [r.label, r]);

// A file link can be made on every Linux and macOS runner; only Windows without the symlink privilege may skip those rows.
const runs = (kind) => kind === 'file link (simulated)' || (kind === 'hard link' ? hardLinks : fileLinks) || process.platform !== 'win32';
if (process.platform !== 'win32') {
  test('this runner can make file links and hard links (so no row below is skipped here)', () => {
    expect(fileLinks).toBe(true);
    expect(hardLinks).toBe(true);
  });
}

describe('the readers, on a real tree', () => {
  beforeEach(setup);
  afterEach(teardown);
  for (const [kind] of KINDS) {
    const t = runs(kind) ? test : test.skip;
    const isLink = kind !== 'hard link';
    describe(kind, () => {
      t.each(ROWS)('%s: refused, told once, never read', async (_label, row) => {
        if (row.seed) { row.seed(); }
        const { touches } = plantWith(kind)(row.file(), decoy);
        const got = asText(await settle(row.read));
        expect(got).not.toContain(SECRET);
        if (isLink && row.door) { // the folder's door refuses the link with its own sentence; no read-helper notice
          expect(got).toMatch(row.door);
          expect(noticesSaid()).toEqual([]);
        } else { // the read helper: reads as missing, and one notice says why
          expect(got).toMatch(row.missing);
          expect(noticesSaid()).toHaveLength(1);
          expect(noticesSaid()[0]).toMatch(new RegExp(`^Notice: a file in a ${row.kind || '(session|council run)'} folder`));
        }
        expect(touches).toEqual([]); // the file was never opened or read
        expect(fs.readFileSync(decoy, 'utf8')).toContain(SECRET); // the decoy is left as it was
      });
    });
  }
  test.each(ROWS)('positive control: %s reads the ordinary file', async (_label, row) => {
    if (row.seed) { row.seed(); }
    const got = asText(await settle(row.read));
    expect(got).toMatch(row.present);
    expect(got).not.toMatch(row.missing);
    expect(noticesSaid()).toEqual([]);
  });
});

/**
 * A read-modify-write of a run or session record never merges into an empty record when the record was not read:
 * a refused file (here a hard link to a local decoy) fails that write with an error, and the name still holds what
 * it held (no stub was written over it); the decoy is unchanged.
 */
describe('a read-modify-write fails, never merging into an empty record, when the record is refused', () => {
  beforeEach(setup);
  afterEach(teardown);
  const t = runs('hard link') ? test : test.skip;
  const RMW = [
    ['council run.json (checkpoint)', () => path.join(tree.runDir, 'run.json'),
      () => require('../src/council/run-state').checkpoint(tree.runDir, { status: 'running' })],
    ['a leg record (writeLegPatch)', () => s1('metadata.json'),
      () => require('../src/sidecar/fanout-leg-meta').writeLegPatch(path.join(tree.sessions, 's1'), { status: 'complete' })],
    ['a wave record (writeWaveMetadata)', () => path.join(tree.sessions, 'w2', 'metadata.json'),
      () => require('../src/sidecar/fanout-wave-io').writeWaveMetadata(path.join(tree.sessions, 'w2'), { status: 'complete' })],
    ['a session record (createSessionMetadata)', () => s1('metadata.json'),
      () => require('../src/sidecar/start-metadata').createSessionMetadata('s1', tree.project, { model: 'm', briefing: 'b' })],
  ];
  t.each(RMW)('%s: the write fails with an error and nothing is written', (_label, fileOf, write) => {
    const file = fileOf();
    plantWith('hard link')(file, decoy);
    const before = fs.readFileSync(decoy, 'utf8');
    expect(write).toThrow(/was not read because it shares its contents with another name on disk \(a hard link\), so amicus does not update it/);
    expect(fs.readFileSync(decoy, 'utf8')).toBe(before);
    expect(fs.readFileSync(file, 'utf8')).toBe(before); // the name was not replaced by a stub
  });
  t('progress: the terminal record is not written over a refused progress.json (the writer reports false)', () => {
    const file = s1('progress.json');
    fs.writeFileSync(file, '{}');
    plantWith('hard link')(file, decoy);
    const before = fs.readFileSync(decoy, 'utf8');
    expect(require('../src/sidecar/progress').writeTerminalProgressSafe(path.join(tree.sessions, 's1'), 'boom')).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });
  test.each(RMW)('positive control: %s writes over the ordinary record', (_label, fileOf, write) => {
    const file = fileOf();
    if (!fs.existsSync(file)) { fs.writeFileSync(file, '{}'); }
    const before = fs.readFileSync(file, 'utf8');
    write();
    expect(fs.readFileSync(file, 'utf8')).not.toBe(before);
  });
});

test('every read-modify-write of a run or session record reads through readRecordForWrite', () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const [f, fn] of [['src/council/run-state.js', 'readRunForWrite'], ['src/sidecar/fanout-leg-meta.js', 'writeLegPatch'],
    ['src/sidecar/fanout-wave-io.js', 'writeWaveMetadata'], ['src/sidecar/start-metadata.js', 'createSessionMetadata'],
    ['src/sidecar/progress.js', 'writeTerminalProgressSafe'], ['src/sidecar/fanout-retry.js', 'retryFailedWave']]) {
    const text = src(f);
    const body = text.slice(text.indexOf(`function ${fn}(`));
    expect(body.slice(0, body.indexOf('\n}\n'))).toContain('readRecordForWrite(');
  }
});
