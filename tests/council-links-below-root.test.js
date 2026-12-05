'use strict';
/**
 * Below a root that has already been checked (a fenced council run dir, a project's sessions dir), a
 * link is never followed (src/utils/fence-resolver.js, contract point 4). The checks sit at the choke
 * points every reader goes through:
 * - path-fence.js :: fenceRunDir lists the run dir once and refuses the run when any entry in it is a
 *   link, wherever it points;
 * - session-manager.js :: getSessionDir / resolveSessionsPath refuse a session (wave, leg) entry that is
 *   a link, and a session dir with a link directly inside it;
 * - the Workspace's per-artifact reads go through fence-resolver.js :: resolveBelow.
 * A link that resolves inside the same root is refused too: amicus never creates one there.
 *
 * Real links here go to LOCAL directories only (a junction on Windows, a symlink elsewhere), except a
 * Windows junction to a TEST-NET-1 UNC path (creating one touches no target). File links, which this
 * Windows machine cannot create, are exercised through an injected model filesystem on every platform.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
// Links first: a junction to an unreachable target defeats a plain recursive remove (Node 22 on Windows).
const { removeTree } = require('./helpers/fs-decoy-spy');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { fenceRunDir } = require('../src/utils/path-fence');
const { buildCouncilStatusPayload } = require('../src/mcp-council-awareness');
const { getSessionDir } = require('../src/session-manager');
const { getRunDetail } = require('../src/workspace/run-detail');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const winOnly = process.platform === 'win32' ? test : test.skip;

let root;
beforeEach(() => { root = tempRoot('links-below-'); });
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

/** A project with a running council run whose one stage records `stageProject` (default: the run dir). */
function seedRun(stageProject) {
  const project = path.join(root, 'proj');
  const runDir = path.join(project, 'council-lb1');
  fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-lb1.json'), JSON.stringify({ runId: 'lb1', runDir }));
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'lb1', status: 'running',
    createdAt: '2026-12-03T00:00:00.000Z', bench: ['a'], stages: [{ name: 'stage1', status: 'running', project: stageProject || runDir, waveId: 'w1' }] }));
  return { project, runDir };
}
/** A wave record with 7 legs, as a location outside the run would answer. */
function waveAt(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ type: 'wave', legs: ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7'] }));
}

describe('a link BELOW the fenced run dir that leads out of it is not followed', () => {
  test('a wave dir that is a link to a directory outside the project: status counts no legs from it', () => {
    const { project, runDir } = seedRun();
    const outside = path.join(root, 'outside', 'w');
    waveAt(outside);
    fs.mkdirSync(path.join(runDir, '.claude', 'amicus_sessions'), { recursive: true });
    fs.symlinkSync(outside, path.join(runDir, '.claude', 'amicus_sessions', 'w1'), DIR_LINK);
    expect(buildCouncilStatusPayload(project, 'lb1').legsTotal).toBeNull();
    expect(() => getSessionDir(runDir, 'w1')).toThrow(/is a link inside amicus's sessions directory, where amicus creates no links and follows none/);
  });

  test('the run dir\'s _scratch as a link to a directory outside the project: the run is refused, no legs read', () => {
    const { project, runDir } = seedRun();
    const outside = path.join(root, 'outside', 'scratch');
    waveAt(path.join(outside, '.claude', 'amicus_sessions', 'w1'));
    fs.symlinkSync(outside, path.join(runDir, '_scratch'), DIR_LINK);
    const reads = jest.spyOn(fs, 'readFileSync');
    expect(buildCouncilStatusPayload(project, 'lb1')).toBeNull(); // the fence refuses the run itself
    expect(reads.mock.calls.filter(([p]) => String(p).startsWith(outside))).toEqual([]);
  });

  test('a run-dir entry (report.html) that is a link out of the run dir: the Workspace refuses the run', () => {
    const { project, runDir } = seedRun();
    fs.mkdirSync(path.join(root, 'outside', 'x'), { recursive: true });
    fs.symlinkSync(path.join(root, 'outside', 'x'), path.join(runDir, 'report.html'), DIR_LINK);
    const d = getRunDetail(project, 'lb1');
    expect(d.error).toBeTruthy(); // report.html is a run-dir entry: the fence refuses the run
  });

  test.each([['out of the run dir', 'outside'], ['to another directory inside the run dir', 'inside']])(
    'a seat artifact (review-a.md) that is a link %s: the Workspace refuses the run', (_label, where) => {
      const { project, runDir } = seedRun();
      const target = where === 'outside' ? path.join(root, 'outside', 'r') : path.join(runDir, 'kept-review');
      fs.mkdirSync(target, { recursive: true });
      fs.symlinkSync(target, path.join(runDir, 'review-a.md'), DIR_LINK);
      expect(getRunDetail(project, 'lb1').error).toBe('run directory holds a link (review-a.md), which amicus does not follow '
        + 'inside a run directory: replace it with the real file or directory');
    });

  winOnly('_scratch as a junction to a TEST-NET-1 UNC path: refused, no call on it', () => {
    const { project, runDir } = seedRun();
    fs.symlinkSync('\\\\192.0.2.6\\share\\x', path.join(runDir, '_scratch'), 'junction');
    const spy = installFsTouchSpy(['192.0.2.6']);
    let doc;
    try { doc = buildCouncilStatusPayload(project, 'lb1'); } finally { spy.uninstall(); }
    expect(doc).toBeNull();
    expect(spy.touches).toEqual([]);
  });
});

describe('a link that resolves inside the same root is refused too (amicus never creates one there)', () => {
  test('a wave dir that is a link to another directory inside the sessions dir: no legs counted from it', () => {
    const { project, runDir } = seedRun();
    const sd = path.join(runDir, '.claude', 'amicus_sessions');
    waveAt(path.join(sd, 'kept-w1'));
    fs.symlinkSync(path.join(sd, 'kept-w1'), path.join(sd, 'w1'), DIR_LINK);
    expect(buildCouncilStatusPayload(project, 'lb1').legsTotal).toBeNull();
  });

  test('_scratch as a link to another directory inside the run dir: the run is refused (no link below a run dir is followed)', () => {
    const { project, runDir } = seedRun();
    const inner = path.join(runDir, 'scratch-real');
    waveAt(path.join(inner, '.claude', 'amicus_sessions', 'w1'));
    fs.symlinkSync(inner, path.join(runDir, '_scratch'), DIR_LINK);
    const run = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf-8'));
    run.stages[0].project = path.join(runDir, '_scratch');
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(run));
    expect(buildCouncilStatusPayload(project, 'lb1')).toBeNull();
  });
});

describe('file links, through an injected model filesystem (every platform)', () => {
  // /p is the project, /p/run the run dir; `links` maps a path to its link target.
  function model(platform, links) {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const calls = [];
    const isLink = (p) => Object.prototype.hasOwnProperty.call(links, P.resolve(p));
    const dirs = new Set(['/', '/p', '/p/run', 'C:\\', 'C:\\p', 'C:\\p\\run'].map((d) => P.resolve(d)));
    return {
      calls,
      fs: {
        realpathSync: (p) => { calls.push(['realpath', p]); return P.resolve(p); },
        lstatSync: (p) => {
          calls.push(['lstat', p]);
          if (isLink(p) || dirs.has(P.resolve(p))) { return { isSymbolicLink: () => isLink(p) }; }
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        },
        readlinkSync: (p) => { calls.push(['readlink', p]); return links[P.resolve(p)]; },
        readdirSync: (p, o) => { // every directory and link the model holds, listed in its parent
          calls.push(['readdir', p]);
          const names = [...Object.keys(links), ...dirs].filter((k) => P.dirname(k) !== k && P.dirname(k) === P.resolve(p)).map((k) => P.basename(k));
          return o && o.withFileTypes ? names.map((name) => ({ name, isSymbolicLink: () => isLink(P.join(p, name)) })) : names;
        },
      },
    };
  }
  function fenceWith(platform, project, runDir, links) {
    const m = model(platform, links);
    const all = installFsTouchSpy(['']);
    let value;
    try { value = fenceRunDir(project, runDir, { fs: m.fs, platform }); } finally { all.uninstall(); }
    return { value, calls: m.calls, touches: all.touches };
  }
  test.each([
    ['darwin', '/p/run/run.json', '/net/192.0.2.6/x'],
    ['darwin', '/p/run/events.jsonl', '../../../net/192.0.2.6/e'],
    ['win32', 'C:\\p\\run\\run.json', '\\\\192.0.2.6\\share\\run.json'],
  ])('%s: %s -> %s refuses the run, with no call on the target', (platform, at, target) => {
    const P = platform === 'win32' ? path.win32 : path.posix;
    const project = platform === 'win32' ? 'C:\\p' : '/p';
    const r = fenceWith(platform, project, P.join(project, 'run'), { [P.resolve(at)]: target });
    expect(r.value.ok).toBe(false);
    expect(r.calls.filter(([, p]) => /192\.0\.2\.6/.test(p))).toEqual([]);
    expect(r.touches).toEqual([]);
  });

  test('darwin: run.json as a link is refused wherever it points (a local file outside the run dir, or inside it), named', () => {
    expect(fenceWith('darwin', '/p', '/p/run', { '/p/run/run.json': '/p/other.json' }).value).toEqual({ ok: false, reason: 'escapes', link: 'run.json' });
    expect(fenceWith('darwin', '/p', '/p/run', { '/p/run/run.json': 'records/run.json' }).value).toEqual({ ok: false, reason: 'escapes', link: 'run.json' });
  });
});
