'use strict';
// B-IO-1: sessions-index.json must never hold a relative project path.
//
// `AMICUS_PROJECT_DIR=./proj` reached recordSession as './proj' (project-path.js ::
// canonicalProjectPath never resolves), and `amicus doctor --fix` then judged the row against ITS
// cwd. The first describes cover the write side; the later ones the prune side.
//
// Seam choice: recordSession passes process.cwd() to path.resolve explicitly. Under jest a
// jest.spyOn(process, 'cwd') reaches that call, but NOT the cwd read inside Node's own
// path.resolve(rel), so expectations are built from the spied dir (path.resolve(cwdA, rel)),
// never from an unspied path.resolve(rel). No process-wide, worker-unsafe process.chdir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  recordSession, lookupSessionProject, readIndex, isAbsoluteProjectPath,
} = require('../src/utils/session-index');
const { canonicalProjectPath } = require('../src/utils/project-path');

/** Run fn with process.cwd() reporting `dir`; always restored. */
function withCwd(dir, fn) {
  const spy = jest.spyOn(process, 'cwd').mockReturnValue(dir);
  try { return fn(); } finally { spy.mockRestore(); }
}

describe('session-index: a relative project is recorded absolute (B-IO-1, write side)', () => {
  let configDir;
  let prevConfigDir;
  const cwdA = path.join(os.tmpdir(), 'amicus-idxrel-cwd-a');
  const cwdB = path.join(os.tmpdir(), 'amicus-idxrel-cwd-b');

  beforeEach(() => {
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-idxrel-'));
    prevConfigDir = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = configDir;
  });

  afterEach(() => {
    if (prevConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; }
    else { process.env.AMICUS_CONFIG_DIR = prevConfigDir; }
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  test.each(['./proj', 'proj', '.', '../x'])(
    'a relative project %j is stored as the cwd-resolved canonical path',
    (rel) => {
      withCwd(cwdA, () => {
        recordSession('rel-task', rel);
        const stored = lookupSessionProject('rel-task');
        expect(stored).toBe(canonicalProjectPath(path.resolve(cwdA, rel)));
        expect(stored).not.toBe(rel);
        expect(isAbsoluteProjectPath(stored)).toBe(true);
      });
    },
  );

  test('the same relative spelling from two cwds yields two different absolute rows', () => {
    withCwd(cwdA, () => recordSession('from-a', './proj'));
    withCwd(cwdB, () => recordSession('from-b', './proj'));
    const index = readIndex();
    expect(index['from-a']).toBe(canonicalProjectPath(path.resolve(cwdA, 'proj')));
    expect(index['from-b']).toBe(canonicalProjectPath(path.resolve(cwdB, 'proj')));
    expect(index['from-a']).not.toBe(index['from-b']);
    expect(isAbsoluteProjectPath(index['from-a'])).toBe(true);
    expect(isAbsoluteProjectPath(index['from-b'])).toBe(true);
  });

  test('a drive-relative project (C:proj) is stored absolute on every platform', () => {
    withCwd(cwdA, () => {
      recordSession('drive-rel', 'C:proj');
      expect(isAbsoluteProjectPath(lookupSessionProject('drive-rel'))).toBe(true);
    });
  });

  // Preservation pins (GREEN at base): an already-absolute spelling must be stored exactly as
  // before, on every platform, so no existing row's meaning or the existing tests change.
  test.each([
    ['c:\\Users\\me\\projA\\', 'C:/Users/me/projA'],
    ['//srv/share/p', '//srv/share/p'],
    ['\\\\srv\\share\\p', '//srv/share/p'],
    ['/home/me/projA', '/home/me/projA'],
  ])('an absolute project %j is stored unchanged by resolution: %j', (input, expected) => {
    withCwd(cwdA, () => {
      recordSession('abs-task', input);
      expect(lookupSessionProject('abs-task')).toBe(expected);
    });
  });

  test('a throwing process.cwd() does not break recordSession (never blocks a session start)', () => {
    const spy = jest.spyOn(process, 'cwd').mockImplementation(() => { throw new Error('uv_cwd'); });
    try {
      expect(() => recordSession('cwd-throws', './proj')).not.toThrow();
    } finally { spy.mockRestore(); }
    expect(lookupSessionProject('cwd-throws')).toBeNull();
  });

  test.each(['', undefined])('an empty project %j records nothing', (empty) => {
    recordSession('empty-task', empty);
    expect(readIndex()).toEqual({});
  });
});

describe('session-index :: isAbsoluteProjectPath', () => {
  test.each([
    'C:/x', 'c:\\x', '//srv/share/p', '\\\\srv\\share\\p', '/home/me/projA', '/proj/a',
  ])('%j is absolute', (p) => { expect(isAbsoluteProjectPath(p)).toBe(true); });

  test.each([
    '', './proj', 'proj', '.', '..', 'a/b', 'C:proj', 'C:', undefined, null, 5, {},
  ])('%j is not absolute', (p) => { expect(isAbsoluteProjectPath(p)).toBe(false); });
});

describe('session-index-prune: a relative row is never judged (B-IO-1, prune side)', () => {
  const { listStaleSessionIndexEntries, pruneStaleSessionIndexEntries } = require('../src/utils/session-index-prune');
  let configDir;
  let prevConfigDir;
  let indexFile;

  beforeEach(() => {
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-idxrel-prune-'));
    prevConfigDir = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = configDir;
    indexFile = path.join(configDir, 'sessions-index.json');
  });

  afterEach(() => {
    if (prevConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; }
    else { process.env.AMICUS_CONFIG_DIR = prevConfigDir; }
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  // Seam choice: an injected statSync that ALWAYS reports ENOENT. That is exactly what the
  // doctor's real statSync reports for './proj' from the wrong cwd, without needing the OS cwd.
  const enoent = () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; };

  test('relative rows already on disk are not listed stale, and are never stat-ed, even when statSync says ENOENT', () => {
    fs.writeFileSync(indexFile, JSON.stringify({
      'rel-dot': './proj', 'rel-name': 'proj', 'rel-drive': 'C:proj', 'abs-dead': '/gone/p',
    }));
    const seen = [];
    const result = listStaleSessionIndexEntries({ statSync: (p) => { seen.push(p); return enoent(); } });
    expect(result.staleTaskIds).toEqual(['abs-dead']);   // the absolute dead row is still stale
    expect(seen).toEqual(['/gone/p']);                  // the relative paths never reached statSync
    expect(result).toMatchObject({ entryCount: 4, distinctProjectCount: 1, staleProjectCount: 1 });
  });

  test('list -> prune leaves every relative row byte-identical on disk', () => {
    const rows = { 'rel-dot': './proj', 'rel-name': 'proj', 'rel-drive': 'C:proj', 'abs-dead': '/gone/p' };
    fs.writeFileSync(indexFile, JSON.stringify(rows));
    const { staleTaskIds } = listStaleSessionIndexEntries({ statSync: enoent });
    expect(pruneStaleSessionIndexEntries(staleTaskIds)).toBe(1);
    expect(JSON.parse(fs.readFileSync(indexFile, 'utf-8'))).toEqual({
      'rel-dot': './proj', 'rel-name': 'proj', 'rel-drive': 'C:proj',
    });
  });

  test('prune driven directly with only relative rows and no ids removes nothing; the doctor line counts zero checked', () => {
    const { evaluateSessionIndexPrune } = require('../src/utils/session-index-prune');
    fs.writeFileSync(indexFile, JSON.stringify({ a: './proj', b: 'proj' }));
    expect(pruneStaleSessionIndexEntries([])).toBe(0);
    const listed = listStaleSessionIndexEntries({ statSync: enoent });
    expect(listed).toMatchObject({ staleTaskIds: [], entryCount: 2, distinctProjectCount: 0 });
    expect(evaluateSessionIndexPrune({ fix: true, listStaleSessionIndexEntries: () => listed,
      pruneStaleSessionIndexEntries }).message).toBe('0 stale rows (2 entries, 0 distinct project(s) checked)');
    expect(JSON.parse(fs.readFileSync(indexFile, 'utf-8'))).toEqual({ a: './proj', b: 'proj' });
  });

  test('a hostile relative row (../../Windows) is kept, not stat-ed, not pruned', () => {
    fs.writeFileSync(indexFile, JSON.stringify({ evil: '../../../../Windows' }));
    const seen = [];
    const result = listStaleSessionIndexEntries({ statSync: (p) => { seen.push(p); return enoent(); } });
    expect(result.staleTaskIds).toEqual([]);
    expect(seen).toEqual([]);
    expect(JSON.parse(fs.readFileSync(indexFile, 'utf-8'))).toEqual({ evil: '../../../../Windows' });
  });
});

describe('B-IO-1 end to end: the real fs across two cwds (child processes)', () => {
  // Seam choice: a CHILD PROCESS per cwd. process.chdir() is process-wide and unsupported in jest
  // worker threads, and fs.statSync resolves a relative path against the OS cwd, which a
  // process.cwd spy cannot move. The child (tests/helpers/session-index-cwd-child.js) is the
  // same shape as probe-io1.js.
  const { spawnSync } = require('child_process');
  const CHILD = path.join(__dirname, 'helpers', 'session-index-cwd-child.js');

  test('a project recorded relative from one cwd survives doctor run from another; a legacy relative row is untouched', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-idxrel-e2e-'));
    try {
      const work = path.join(base, 'work');
      const other = path.join(base, 'other');
      fs.mkdirSync(path.join(work, 'proj'), { recursive: true });
      fs.mkdirSync(other);
      const cfg = path.join(base, 'cfg');
      const env = { ...process.env, AMICUS_CONFIG_DIR: cfg };
      const run = (cwd, ...args) => {
        const r = spawnSync(process.execPath, [CHILD, ...args], { cwd, env, encoding: 'utf8' });
        if (r.status !== 0) { throw new Error(`child ${args.join(' ')} exited ${r.status}: ${r.stderr}`); }
        return r.stdout;
      };

      run(work, 'record', './proj');                       // the post-fix write
      const indexFile = path.join(cfg, 'sessions-index.json');
      const seeded = JSON.parse(fs.readFileSync(indexFile, 'utf-8'));
      seeded['legacy-task'] = './proj';                    // a row an OLD amicus wrote
      fs.writeFileSync(indexFile, JSON.stringify(seeded, null, 2));

      const out = JSON.parse(run(other, 'prune'));         // doctor --fix from ANOTHER cwd
      expect(out.listed.staleTaskIds).toEqual([]);
      expect(out.removed).toBe(0);

      const after = JSON.parse(fs.readFileSync(indexFile, 'utf-8'));
      expect(after['legacy-task']).toBe('./proj');         // never pruned, never rewritten
      expect(fs.realpathSync.native(after['live-task']))
        .toBe(fs.realpathSync.native(path.join(work, 'proj')));  // stored absolute
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
    }
  });
});
