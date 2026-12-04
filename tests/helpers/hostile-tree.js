'use strict';

/**
 * A REAL temporary project for the observing fence tests (tests/fence-observe-*.test.js).
 *
 * seedProject builds an ordinary project: a running council run `r1` (pointer, run.json with no pid,
 * the files the readers open, one wave `w1` with leg `l1` under the run's own sessions dir), a solo
 * session `s1` (with a `filesRead` entry `lib/a.txt`), and a wave `w2` whose leg `l2` has a subagents
 * dir holding an orphaned metadata tmp file. plant(project, where) then replaces ONE entry with a link
 * to a LOCAL decoy directory holding a copy of what was there, so a reader that followed the link would
 * quietly succeed: only the decoy spy (helpers/fs-decoy-spy.js) can tell. A decoy stands in for a
 * network target; markRemote makes the resolver's text gate (src/utils/root-gate.js :: passesRootGate)
 * judge a decoy's path as a network path, so a link ON THE WAY to the sessions dir or a run dir, which
 * amicus follows when its target is local, is judged exactly as a link to a share would be.
 *
 * Links: a junction on Windows (no elevation needed), a symlink elsewhere. A FILE link needs symlink
 * privilege on Windows, so `fileLinks` says whether this machine can make one (capability probe).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const OLD = new Date('2026-01-01T00:00:00.000Z');

/** Can a file symlink be made here? (Windows without symlink privilege: no.) */
const fileLinks = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-'));
  try { fs.writeFileSync(path.join(d, 'f'), ''); fs.symlinkSync(path.join(d, 'f'), path.join(d, 'l'), 'file'); return true; } catch { return false; } finally { fs.rmSync(d, { recursive: true, force: true }); }
})();
/** Can a RELATIVE directory symlink be made here? (Same capability on Windows.) */
const relativeLinks = fileLinks;

const json = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const text = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, v); };

/**
 * @param {string} root a realpath'd temp dir
 * @returns {{project: string, runDir: string, sessions: string, runSessions: string}}
 */
function seedProject(root) {
  const project = path.join(root, 'proj');
  const sessions = path.join(project, '.claude', 'amicus_sessions');
  const runDir = path.join(project, 'council-r1');
  const runSessions = path.join(runDir, '.claude', 'amicus_sessions');
  const now = '2026-12-03T00:00:00.000Z';
  json(path.join(sessions, 'council-r1.json'), { runId: 'r1', runDir });
  json(path.join(runDir, 'run.json'), { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'running', createdAt: now,
    bench: ['a'], stages: [{ name: 'stage1', status: 'running', project: runDir, waveId: 'w1' }] });
  json(path.join(runDir, 'verdict.json'), { overallVerdict: 'pass', tierCounts: {} });
  json(path.join(runDir, 'tally.json'), { runStats: [] });
  text(path.join(runDir, 'report.html'), '<html></html>');
  text(path.join(runDir, 'briefing.md'), 'the briefing');
  text(path.join(runDir, 'events.jsonl'), '');
  text(path.join(runDir, 'review-a.md'), 'a review');
  text(path.join(runDir, 'chair-output.md'), 'the chair');
  fs.mkdirSync(path.join(runDir, '_scratch'), { recursive: true });
  json(path.join(runSessions, 'w1', 'metadata.json'), { type: 'wave', legs: ['l1'] });
  json(path.join(runSessions, 'l1', 'metadata.json'), { taskId: 'l1', status: 'running', model: 'm', createdAt: now });
  json(path.join(runSessions, 'l1', 'progress.json'), { usage: { cost: { total: 0.01 } } });
  json(path.join(sessions, 's1', 'metadata.json'), { taskId: 's1', status: 'complete', model: 'm', agent: 'Plan', createdAt: now,
    completedAt: now, filesRead: ['lib/a.txt'] });
  text(path.join(sessions, 's1', 'summary.md'), 'the summary');
  text(path.join(sessions, 's1', 'conversation.jsonl'), '');
  text(path.join(sessions, 's1', 'initial_context.md'), 'the context');
  json(path.join(sessions, 'w2', 'metadata.json'), { type: 'wave', taskId: 'w2', status: 'running', legs: ['l2'], createdAt: now });
  text(path.join(sessions, 'w2', 'briefing.md'), 'the wave briefing');
  json(path.join(sessions, 'l2', 'metadata.json'), { taskId: 'l2', status: 'running', model: 'm', createdAt: now });
  const tmp = path.join(sessions, 'l2', 'subagents', 'sub1', '.metadata.json.1.tmp');
  text(tmp, '{}');
  fs.utimesSync(tmp, OLD, OLD);
  text(path.join(project, 'lib', 'a.txt'), 'a');
  return { project, runDir, sessions, runSessions };
}

/**
 * Where a link can be planted, relative to the project; `way`: on the way to the sessions dir or a run
 * dir (followed when local, so its decoy is marked remote); `file`: a FILE link (needs `fileLinks`).
 */
const PLANTS = {
  'run dir': { at: 'council-r1', way: true },
  '.claude': { at: '.claude', way: true },
  'sessions dir': { at: path.join('.claude', 'amicus_sessions'), way: true },
  'lib (a filesRead dir)': { at: 'lib', way: true },
  'run _scratch': { at: path.join('council-r1', '_scratch') },
  'run .claude': { at: path.join('council-r1', '.claude') },
  'run sessions dir': { at: path.join('council-r1', '.claude', 'amicus_sessions') },
  'run wave w1': { at: path.join('council-r1', '.claude', 'amicus_sessions', 'w1') },
  'run leg l1': { at: path.join('council-r1', '.claude', 'amicus_sessions', 'l1') },
  'session s1': { at: path.join('.claude', 'amicus_sessions', 's1') },
  'wave w2': { at: path.join('.claude', 'amicus_sessions', 'w2') },
  'leg l2': { at: path.join('.claude', 'amicus_sessions', 'l2') },
  'l2 subagents': { at: path.join('.claude', 'amicus_sessions', 'l2', 'subagents') },
  'run.json': { at: path.join('council-r1', 'run.json'), file: true },
  'report.html': { at: path.join('council-r1', 'report.html'), file: true },
  'review-a.md': { at: path.join('council-r1', 'review-a.md'), file: true },
  's1 metadata.json': { at: path.join('.claude', 'amicus_sessions', 's1', 'metadata.json'), file: true },
  // A file's name taken by a DIRECTORY link (a junction on Windows, where a file link needs privilege).
  'run.json (a directory link)': { at: path.join('council-r1', 'run.json'), asDir: true },
  'report.html (a directory link)': { at: path.join('council-r1', 'report.html'), asDir: true },
  'review-a.md (a directory link)': { at: path.join('council-r1', 'review-a.md'), asDir: true },
};

/**
 * Replace the entry `where` with a link to a fresh decoy holding a copy of it (or, for `real: true`, leave
 * it and return the entry itself as the watched directory: the positive control). `inProject`: put the
 * link's target inside the project (a run dir moved to another folder of the project stays contained).
 * @returns {{watched: string, way: boolean}}
 */
function plant(root, project, where, { real = false, inProject = false } = {}) {
  const spec = PLANTS[where];
  const at = path.join(project, spec.at);
  if (real) { return { watched: at, way: !!spec.way }; }
  const decoy = path.join(inProject ? project : root, `decoy-${Object.keys(PLANTS).indexOf(where)}`);
  if (spec.asDir) { fs.mkdirSync(decoy); fs.copyFileSync(at, path.join(decoy, path.basename(at))); } else { fs.cpSync(at, decoy, { recursive: true }); }
  fs.rmSync(at, { recursive: true, force: true });
  fs.symlinkSync(decoy, at, spec.file ? 'file' : DIR_LINK);
  return { watched: decoy, way: !!spec.way };
}

/**
 * Make the resolver's text gate judge every path under `dirs` as a network path (the stand-in for a link
 * target on a share). Restored by jest.restoreAllMocks().
 */
function markRemote(dirs) {
  const rootGate = require('../../src/utils/root-gate');
  const original = rootGate.passesRootGate;
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const under = (t) => typeof t === 'string' && dirs.some((d) => {
    const r = path.relative(fold(d), fold(path.resolve(t)));
    return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
  });
  jest.spyOn(rootGate, 'passesRootGate').mockImplementation((dir, t, platform) => (under(t) ? false : original(dir, t, platform)));
}

/** Run fn with stdout/stderr/console captured and process.exit turned into a return value. */
async function capture(fn) {
  let out = ''; let err = '';
  const spies = [
    jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += String(s); return true; }),
    jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err += String(s); return true; }),
    jest.spyOn(console, 'log').mockImplementation((...a) => { out += `${a.join(' ')}\n`; }),
    jest.spyOn(console, 'error').mockImplementation((...a) => { err += `${a.join(' ')}\n`; }),
    jest.spyOn(console, 'warn').mockImplementation((...a) => { err += `${a.join(' ')}\n`; }),
    jest.spyOn(process, 'exit').mockImplementation((c) => { throw Object.assign(new Error('exited'), { exitCode: c }); }),
  ];
  let ret; let threw = null;
  try { ret = await fn(); } catch (e) {
    if (e.message === 'exited') { ret = e.exitCode; } else { threw = e; }
  } finally { for (const s of spies) { s.mockRestore(); } }
  return { ret, out, err, threw };
}

/**
 * Define the observing suite for `entryPoints` ([label, plants, run(project, root)] rows; `plants` are the
 * PLANTS keys the entry point reads through) in the calling test file:
 * 1. each planted link is not followed, by its text or through it, and its decoy is left as it was;
 * 2. CONTROL: without the link, watching the real entry, the entry point does read there (so no case
 *    can pass because the entry point never looked);
 * 3. a link ON THE WAY whose target is local (inside the project) is followed, and only the physical
 *    path the resolver returned is used, never a path spelled across the link.
 * A FILE link needs symlink privilege on Windows: those rows run only where `fileLinks` is true.
 * @param {string} prefix the temp dir prefix
 * @param {Array<[string, string[], function(string, string): *]>} entryPoints
 */
function defineFenceObservation(prefix, entryPoints) {
  const { installDecoySpy, snapshot } = require('./fs-decoy-spy');
  let root;
  beforeEach(() => { jest.resetModules(); root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix))); });
  afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
  const cases = [];
  for (const [label, plants, run] of entryPoints) { for (const where of plants) { cases.push([label, where, run]); } }
  const runnable = cases.filter(([, where]) => !PLANTS[where].file || fileLinks);
  const observe = async (where, run, opts) => {
    const { project } = seedProject(root);
    const p = plant(root, project, where, opts);
    if (p.way && !opts.real && !opts.inProject) { markRemote([p.watched]); }
    const before = snapshot(p.watched);
    const spy = installDecoySpy([p.watched], { refuse: !opts.real && !opts.inProject,
      textBelow: opts.inProject ? [path.join(project, PLANTS[where].at)] : [] });
    try { await capture(() => run(project, root)); } finally { spy.uninstall(); }
    return { touches: spy.touches, below: spy.below, unchanged: JSON.stringify(snapshot(p.watched)) === JSON.stringify(before) };
  };
  describe('a planted link is not followed, by its text or through it, and nothing is written through it', () => {
    test.each(runnable)('%s: %s', async (_label, where, run) => {
      const o = await observe(where, run, {});
      expect({ where, touches: o.touches, unchanged: o.unchanged }).toEqual({ where, touches: [], unchanged: true });
    });
  });
  describe('control: without the link, the entry point does read there', () => {
    test.each(runnable)('%s: %s', async (_label, where, run) => {
      expect((await observe(where, run, { real: true })).touches.length).toBeGreaterThan(0);
    });
  });
  const way = runnable.filter(([, where]) => PLANTS[where].way);
  if (way.length) {
    describe('a local link on the way is followed, and only the returned physical path is used', () => {
      test.each(way)('%s: %s', async (_label, where, run) => {
        const o = await observe(where, run, { inProject: true });
        expect(o.touches.length).toBeGreaterThan(0);
        expect({ where, below: o.below }).toEqual({ where, below: [] });
      });
    });
  }
}

module.exports = { seedProject, plant, markRemote, capture, defineFenceObservation, PLANTS, fileLinks, relativeLinks, DIR_LINK };
