'use strict';
/**
 * Writers into a council run dir go through the same rule as its readers (src/utils/fence-resolver.js,
 * contract point 4): no link below a run dir is followed, for a write either. A run dir whose `.claude`,
 * sessions dir, `_scratch` or `_scratch/.claude` is a link (a folder chosen as --out-dir that already held
 * one) is refused before anything is written, with the entry named, instead of writing a run that no
 * reader would ever read back. Real temp trees with LOCAL junctions/symlinks to LOCAL decoys; nothing is
 * launched: the wave launcher is driven with its fanout seam, which records and never runs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installDecoySpy, snapshot, removeTree } = require('../helpers/fs-decoy-spy');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let runDir; let decoy;
beforeEach(() => {
  jest.resetModules();
  root = tempRoot('run-writers-');
  project = path.join(root, 'proj');
  runDir = path.join(project, 'out');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(path.join(decoy, 'amicus_sessions'), { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
});
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

const seed = () => ({ runDir, runId: 'r1', project, models: ['a'], chair: 'a', critic: null, lenses: [], template: null });
const LINKS = [['.claude'], [path.join('.claude', 'amicus_sessions')], ['_scratch'], [path.join('_scratch', '.claude')]];
function plantAt(rel) {
  const at = path.join(runDir, rel);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(decoy, at, DIR_LINK);
}

describe('initCouncilRun: a link below the run dir is refused before anything is written', () => {
  test.each(LINKS)('%s', (rel) => {
    plantAt(rel);
    const before = snapshot(decoy);
    const spy = installDecoySpy([decoy]);
    let threw = null;
    try { require('../../src/council/run-state').initCouncilRun(seed()); } catch (e) { threw = e; } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(snapshot(decoy)).toEqual(before);
    expect(threw && threw.message).toMatch(/^(Error: )?Choose a dedicated (--out-dir|outDir) \(an empty folder, or one only amicus writes to\)\. This one holds a link, /);
    expect(threw.message).toContain(rel.split(path.sep)[0]);
    expect(fs.existsSync(path.join(runDir, 'run.json'))).toBe(false);
  });
  test('control: a plain run dir is seeded', () => {
    require('../../src/council/run-state').initCouncilRun(seed());
    expect(fs.existsSync(path.join(runDir, 'run.json'))).toBe(true);
  });
});

describe('launchWave: a stage root with a link below the run dir is refused, and nothing is launched', () => {
  test.each(LINKS)('%s', async (rel) => {
    plantAt(rel);
    const fanoutFn = jest.fn(async () => ({ wave: null, exitCode: 0 }));
    const { launchWave } = require('../../src/council/run-launch').createLaunchers({ fanoutFn });
    const stage = rel.startsWith('_scratch') ? path.join(runDir, '_scratch') : runDir;
    const spy = installDecoySpy([decoy]);
    let threw = null;
    try { await launchWave({ models: ['a'], prompt: 'p', project: stage, waveId: 'w1', role: 'seat' }); } catch (e) { threw = e; } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(fanoutFn).not.toHaveBeenCalled();
    expect(threw && threw.message).toMatch(/^(Error: )?Choose a dedicated (--out-dir|outDir) \(an empty folder, or one only amicus writes to\)\. This one holds a link, /);
  });
});

test('the session door (getSessionDir) refuses a `.claude` link inside a run dir that leads outside it, touching nothing there', () => {
  plantAt('.claude');
  const spy = installDecoySpy([decoy]);
  let threw = null;
  try { require('../../src/session-manager').getSessionDir(runDir, 'n1'); } catch (e) { threw = e; } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(threw && threw.message).toMatch(/is a link to a folder outside the project/);
});

// ---- Fix round 4 (W1): a link at a FILE a run writes, and the run dir's own physical place ----
const FILES = ['briefing.md', 'report.html', 'review-a.md', 'chair-output.md', 'run.json'];
const { modelFs } = require('../helpers/model-fs');
const { fileLinks } = require('../helpers/hostile-tree');
/** Can a hard link be made here? (fs.linkSync needs no privilege on NTFS or POSIX; reported skipped by name if not.) */
const hardLinks = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-cap-'));
  try { fs.writeFileSync(path.join(d, 'f'), ''); fs.linkSync(path.join(d, 'f'), path.join(d, 'g')); return true; } catch { return false; } finally { fs.rmSync(d, { recursive: true, force: true }); }
})();

function plantFileLink(name, asDir) {
  const at = path.join(runDir, name);
  if (asDir) { fs.symlinkSync(decoy, at, DIR_LINK); return decoy; }
  const target = path.join(decoy, 'target.txt');
  fs.writeFileSync(target, 'decoy');
  fs.symlinkSync(target, at, 'file');
  return target;
}

describe('the write door: a link at a file a run writes is refused up front, naming it (model filesystem, every platform)', () => {
  const PLATFORMS = { win32: ['C:\\p', path.win32], darwin: ['/p', path.posix], linux: ['/p', path.posix] };
  const rows = [];
  for (const name of FILES) { for (const platform of Object.keys(PLATFORMS)) { rows.push([name, platform]); } }
  const tree = (platform, extra) => {
    const [proj, P] = PLATFORMS[platform];
    const out = P.join(proj, 'out');
    return { P, proj, out, m: modelFs(platform, { [proj]: 'dir', [out]: 'dir', [P.join(out, 'notes.md')]: 'file', [P.join(out, '_scratch')]: 'dir', ...extra(P, out, proj) }) };
  };
  test.each(rows)('%s on %s', (name, platform) => {
    const { proj, out, m } = tree(platform, (Q, o, p) => ({ [Q.join(o, name)]: { link: Q.join(p, '..', 'elsewhere', 'target') } }));
    const g = require('../../src/council/run-dir-guard').guardRunDir(proj, out, { deps: { fs: m.fs, platform } });
    expect(g.ok).toBe(false);
    expect(g.message).toMatch(/^(Error: )?Choose a dedicated (--out-dir|outDir) \(an empty folder, or one only amicus writes to\)\. This one holds a link, /);
    expect(g.message).toContain(name);
    expect(m.calls.filter(([, p]) => String(p).includes('elsewhere'))).toEqual([]); // never looked through
  });
  test.each(Object.keys(PLATFORMS))('a link inside `_scratch` is refused too (%s)', (platform) => {
    const { proj, out, m } = tree(platform, (Q, o, p) => ({ [Q.join(o, '_scratch', 'bundle.md')]: { link: Q.join(p, '..', 'elsewhere') } }));
    const g = require('../../src/council/run-dir-guard').guardRunDir(proj, out, { deps: { fs: m.fs, platform } });
    expect(g.ok).toBe(false);
    expect(g.message).toContain('bundle.md');
  });
  test.each(Object.keys(PLATFORMS))('control (%s): a run dir of plain files passes, and the physical path is returned', (platform) => {
    const { out, proj, m } = tree(platform, () => ({}));
    expect(require('../../src/council/run-dir-guard').guardRunDir(proj, out, { deps: { fs: m.fs, platform } }))
      .toEqual({ ok: true, physical: out, exists: true });
  });
  test.each(Object.keys(PLATFORMS))('a run dir that does not exist yet is placed below its physically resolved parent (%s)', (platform) => {
    const { P, proj, m } = tree(platform, (Q, o, p) => ({ [Q.join(p, 'via')]: { link: Q.join(p, 'real') }, [Q.join(p, 'real')]: 'dir' }));
    const g = require('../../src/council/run-dir-guard').guardRunDir(proj, P.join(proj, 'via', 'new-run'), { deps: { fs: m.fs, platform } });
    expect(g).toEqual({ ok: true, physical: P.join(proj, 'real', 'new-run'), exists: false });
  });
});

describe('writeRunFile / appendRunFile: a link at the file itself is refused, and nothing is written', () => {
  const writeRunFile = (...a) => require('../../src/utils/run-file-write').writeRunFile(...a); // loaded per test (jest.resetModules)
  const appendRunFile = (...a) => require('../../src/utils/run-file-write').appendRunFile(...a);
  const io = (st) => ({ lstatSync: jest.fn(() => { if (st instanceof Error) { throw st; } return st; }), writeFileSync: jest.fn(), appendFileSync: jest.fn() });
  test.each([['writeRunFile', 'writeFileSync'], ['appendRunFile', 'appendFileSync']])('%s: a model lstat that says link', (fn, call) => {
    const i = io({ isSymbolicLink: () => true, isFile: () => false });
    const f = fn === 'writeRunFile' ? writeRunFile : appendRunFile;
    expect(() => f(path.join('x', 'report.html'), 'd', {}, i)).toThrow(/report\.html is a link inside a run directory/);
    expect(i[call]).not.toHaveBeenCalled();
  });
  test.each([['missing', Object.assign(new Error('ENOENT'), { code: 'ENOENT' })], ['plain', { isSymbolicLink: () => false, isFile: () => true }]])('control: a %s file is written', (_k, st) => {
    const i = io(st);
    writeRunFile(path.join('x', 'report.html'), 'd', { mode: 0o600 }, i);
    expect(i.writeFileSync).toHaveBeenCalledTimes(1);
    expect(i.writeFileSync.mock.calls[0][2]).toMatchObject({ mode: 0o600 });
  });
  // Polish round (N1): an existing regular file with another name on disk (a hard link) is not written through.
  test('a model lstat that says regular file with two names: refused as a hard link, nothing written', () => {
    const i = io({ isSymbolicLink: () => false, isFile: () => true, nlink: 2 });
    expect(() => writeRunFile(path.join('x', 'report.html'), 'd', {}, i)).toThrow(/report\.html is a file shared with another name on disk \(a hard link\)/);
    expect(i.writeFileSync).not.toHaveBeenCalled();
  });
  test('control: a regular file with one name is written', () => {
    const i = io({ isSymbolicLink: () => false, isFile: () => true, nlink: 1 });
    writeRunFile(path.join('x', 'report.html'), 'd', {}, i);
    expect(i.writeFileSync).toHaveBeenCalledTimes(1);
  });
  (hardLinks ? test : test.skip)('a real hard link named report.html is refused, the other name left as it was (needs fs.linkSync)', () => {
    const other = path.join(decoy, 'other.txt');
    fs.writeFileSync(other, 'decoy');
    fs.linkSync(other, path.join(runDir, 'report.html'));
    expect(() => writeRunFile(path.join(runDir, 'report.html'), 'x')).toThrow(/a hard link/);
    expect(fs.readFileSync(other, 'utf8')).toBe('decoy');
  });
  test('an honest second write of the same run file is not refused (amicus never hard-links run files)', () => {
    writeRunFile(path.join(runDir, 'report.html'), 'one');
    writeRunFile(path.join(runDir, 'report.html'), 'two');
    expect(fs.readFileSync(path.join(runDir, 'report.html'), 'utf8')).toBe('two');
  });
  test('an lstat that fails otherwise is not written through (fail closed)', () => {
    const i = io(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
    expect(() => writeRunFile('report.html', 'd', {}, i)).toThrow();
    expect(i.writeFileSync).not.toHaveBeenCalled();
  });
  test.each(FILES)('a real directory link (a junction on Windows) named %s is refused, its target untouched', (name) => {
    const watched = plantFileLink(name, true);
    const before = snapshot(watched);
    const spy = installDecoySpy([decoy]);
    let threw = null;
    try { writeRunFile(path.join(runDir, name), 'x'); } catch (e) { threw = e; } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(snapshot(watched)).toEqual(before);
    expect(threw && threw.message).toMatch(/is a link inside a run directory/);
  });
  // A FILE symlink needs symlink privilege on Windows: listed as skipped BY NAME where it cannot be made; the
  // model rows above cover the same names on every platform.
  (fileLinks ? test.each(FILES) : test.skip.each(FILES))('a real FILE symlink named %s is refused, its target untouched (needs symlink privilege)', (name) => {
    const target = plantFileLink(name, false);
    let threw = null;
    try { writeRunFile(path.join(runDir, name), 'x'); } catch (e) { threw = e; }
    expect(fs.readFileSync(target, 'utf8')).toBe('decoy');
    expect(threw && threw.message).toMatch(/is a link inside a run directory/);
  });
});

describe('the CLI door (council run --out-dir): a link in the out-dir is refused before anything is written', () => {
  const door = (dir, extra = {}) => require('../../src/cli-council-run-tools').checkCouncilRunTools({
    args: { 'out-dir': dir, ...extra }, explicitKeys: new Set(), runDir: path.resolve(project, dir), project, runId: 'r9' });
  test.each(FILES)('a directory link named %s', (name) => {
    plantFileLink(name, true);
    const before = snapshot(decoy);
    const spy = installDecoySpy([decoy]);
    let r;
    try { r = door('out'); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(snapshot(decoy)).toEqual(before);
    expect(r.error && r.error.message).toMatch(/^(Error: )?Choose a dedicated (--out-dir|outDir) \(an empty folder, or one only amicus writes to\)\. This one holds a link, /);
    expect(r.error.message).toContain(name);
  });
  test('control: a plain existing out-dir passes, and the physical run dir is handed on', () => {
    expect(door('out')).toMatchObject({ error: null, runDir });
  });
  test('an out-dir that is itself a link to a folder outside the project is refused (no local tool)', () => {
    fs.symlinkSync(decoy, path.join(project, 'elsewhere'), DIR_LINK);
    const r = door('elsewhere');
    expect(r.error && r.error.message).toMatch(/outside the project/);
  });
});

describe('the MCP door (amicus_council_run outDir): resolved physically, and refused before any write', () => {
  const door = (outDir) => require('../../src/mcp-council-run-dir').resolveMcpRunDir({ outDir }, project, 'r9');
  test.each(FILES)('a directory link named %s', (name) => {
    plantFileLink(name, true);
    const before = snapshot(decoy);
    const r = door('out');
    expect(snapshot(decoy)).toEqual(before);
    expect(r.error).toMatch(/^(Error: )?Choose a dedicated (--out-dir|outDir) \(an empty folder, or one only amicus writes to\)\. This one holds a link, /);
    expect(r.error).toContain(name);
  });
  test('control: a plain existing out-dir resolves to its physical path', () => {
    expect(door('out')).toEqual({ runDir });
  });
  test('an outDir that is a link to a folder outside the project, or below one, is refused', () => {
    fs.symlinkSync(decoy, path.join(project, 'elsewhere'), DIR_LINK);
    expect(door('elsewhere').error).toMatch(/inside the project/);
    expect(door(path.join('elsewhere', 'run')).error).toMatch(/inside the project/);
    expect(fs.existsSync(path.join(decoy, 'run'))).toBe(false);
  });
});

/**
 * Every run-dir writer, and every writer into a session directory (a solo session, a wave, a leg, the MCP
 * server's child debug.log), writes through utils/run-file-write.js (one lstat, a link refused), never a
 * bare fs write or a bare open for writing. The session writers that write only by temp file + rename
 * (utils/atomic-write.js: the rename replaces a link at the target, never writes through it) are listed too,
 * so a bare write added to one of them later is caught here.
 */
const WRITERS = ['src/mcp-council-run.js', 'src/council/run.js', 'src/council/run-launch.js', 'src/council/run-verdict-files.js',
  'src/council/run-assemble.js', 'src/council/chair-packet-file.js', 'src/council/run-stages.js', 'src/council/run-stage2.js', 'src/council/run-stage2-judge.js', 'src/council/run-debate.js',
  'src/council/run-debate-stage.js', 'src/council/run-debate-revote.js', 'src/cli-handlers-council.js', 'src/observe/events.js',
  // session directories (tests/session-dir-writers.test.js observes each)
  'src/mcp-server.js', 'src/mcp-debug-log.js', 'src/sidecar/conversation-mirror.js', 'src/sidecar/session-utils.js',
  'src/sidecar/session-finalize.js', 'src/utils/session-abort.js', 'src/sidecar/fanout-leg.js', 'src/sidecar/fanout.js',
  'src/sidecar/resume.js', 'src/sidecar/continue.js', 'src/sidecar/start.js', 'src/sidecar/start-metadata.js',
  'src/sidecar/progress.js', 'src/sidecar/fanout-wave-io.js', 'src/sidecar/fanout-retry.js', 'src/sidecar/crash-handler.js',
  'src/headless.js', 'src/sidecar/interactive-mirror.js'];
test.each(WRITERS)('%s writes files only through the run-file helper', (file) => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  // `fs.` or a fresh `require('fs').`
  expect(text.match(/(\bfs|require\(['"]fs['"]\))\.(writeFileSync|appendFileSync|createWriteStream|copyFileSync)\(/g)).toBeNull();
  expect(text.match(/(\bfs|require\(['"]fs['"]\))\.openSync\([^)]*,\s*['"`]?[wa]/g)).toBeNull(); // an open for writing or appending
});
/**
 * Every reader of a file inside a session, wave or council run folder (summary.md, metadata.json,
 * conversation.jsonl, wave.json, initial_context.md, briefing.md, progress.json, run.json, a pointer, a run's
 * own files) reads through utils/run-file-read.js (a link or hard link at the file is not read), never a bare
 * fs read. tests/session-file-readers.test.js observes the readers; this list pins that no bare read comes back.
 */
const READERS = ['src/mcp-server.js', 'src/sidecar/read-session.js', 'src/sidecar/read.js', 'src/sidecar/list-search.js',
  'src/sidecar/resume.js', 'src/sidecar/continue.js', 'src/sidecar/start.js', 'src/sidecar/start-metadata.js',
  'src/sidecar/progress.js', 'src/sidecar/crash-handler.js', 'src/sidecar/interactive-abort.js',
  'src/sidecar/fanout-leg.js', 'src/sidecar/fanout-leg-meta.js', 'src/sidecar/fanout-retry.js', 'src/sidecar/fanout-wave-io.js',
  'src/utils/result-schema-rebuild.js', 'src/utils/session-abort.js', 'src/headless.js', 'src/cli-abort-wave.js',
  'src/cli-handlers-abort.js', 'src/cli-handlers-watch.js', 'src/mcp-council-awareness.js', 'src/observe/council-legs.js',
  'src/council/abort-council.js', 'src/council/run-state.js', 'src/council/run-pointer.js', 'src/council/verdict.js',
  'src/council/wave-legs.js', 'src/workspace/artifact-guard.js', 'src/workspace/run-detail.js', 'src/workspace/run-scan.js',
  'src/cli-handlers-pack.js', 'src/observe/events.js'];
test.each(READERS)('%s reads session and run files only through the run-file read helper', (file) => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  expect(text.match(/(\bfs\w*|require\(['"]fs['"]\)|promises)\.(readFileSync|readFile|createReadStream)\(/g)).toBeNull();
  expect(text.match(/(\bfs\w*|require\(['"]fs['"]\))\.openSync\([^)]*,\s*['"`]?r/g)).toBeNull(); // an open for reading
});
test('the session lock creates its file only exclusively (a link or a non-regular file already there is refused before it is read)', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'utils', 'session-lock.js'), 'utf8');
  const writes = text.match(/\bfs\.writeFileSync\([^\n]*/g);
  expect(writes.length).toBeGreaterThan(0);
  for (const w of writes) { expect(w).toContain("flag: 'wx'"); }
  expect(text.indexOf('refuseLinkAt(lockPath')).toBeGreaterThan(-1);
  // the existing lock is read through the read helper (no link, no FIFO, the file judged), after the check
  expect(text.indexOf('refuseLinkAt(lockPath')).toBeLessThan(text.indexOf('readSessionFile(lockPath)'));
  expect(text.match(/fs\.readFileSync\(lockPath/g)).toBeNull();
});

describe('the doors hand on the PHYSICAL run dir: a new run dir reached through an in-project link is created at its target', () => {
  beforeEach(() => {
    fs.mkdirSync(path.join(project, 'real'));
    fs.symlinkSync(path.join(project, 'real'), path.join(project, 'via'), DIR_LINK);
  });
  test('MCP outDir', () => {
    expect(require('../../src/mcp-council-run-dir').resolveMcpRunDir({ outDir: path.join('via', 'new-run') }, project, 'r9'))
      .toEqual({ runDir: path.join(project, 'real', 'new-run') });
  });
  test('CLI --out-dir', () => {
    const dir = path.join('via', 'new-run');
    const r = require('../../src/cli-council-run-tools').checkCouncilRunTools({
      args: { 'out-dir': dir }, explicitKeys: new Set(), runDir: path.resolve(project, dir), project, runId: 'r9' });
    expect(r).toMatchObject({ error: null, runDir: path.join(project, 'real', 'new-run') });
  });
});
