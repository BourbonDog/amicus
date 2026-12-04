'use strict';
/**
 * src/utils/abort-signal.js: the one bridge from an abort to a signal. It looks the process up in the
 * user-level record (src/utils/process-record.js) and returns the pid to signal (the record's, never a
 * file's) and the sentences the result prints. A census below keeps every signal helper call in src/
 * on that bridge. Every kill here is injected; no real process is probed or signalled.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

const rec = require('../src/utils/process-record');
const sig = require('../src/utils/abort-signal');

const ALIVE = () => true;
const dead = () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; };
const base = { kill: ALIVE, readStart: () => null };

let project;
beforeEach(() => { project = tempRoot('asig-'); fs.rmSync(rec.recordsDir(), { recursive: true, force: true }); });
afterEach(() => { fs.rmSync(project, { recursive: true, force: true }); });

const plan = (filePid, deps = {}) => sig.planSignal({ project, kind: 'session', id: 's1', filePid }, { ...base, ...deps });

describe('planSignal', () => {
  test('no record and a pid in the file: no pid, the earlier-version sentence', () => {
    expect(plan(4242)).toEqual({ pid: null, notices: [sig.SENTENCES.legacy] });
    expect(sig.SENTENCES.legacy).toMatch(/earlier version of amicus/);
    expect(sig.SENTENCES.legacy).toMatch(/did not stop its process/);
  });

  test('no record and no pid in the file (a shared-server session): nothing to say', () => {
    expect(plan(null)).toEqual({ pid: null, notices: [] });
    expect(plan(undefined)).toEqual({ pid: null, notices: [] });
  });

  test("a record: the record's pid; the same pid in the file says nothing", () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(plan(4242)).toEqual({ pid: 4242, notices: [] });
    expect(plan(null)).toEqual({ pid: 4242, notices: [] });
  });

  test("a record and a different pid in the file: the record's pid, and the file's value is named as ignored", () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(plan(5555)).toEqual({ pid: 4242, notices: [sig.SENTENCES.fileIgnored] });
    expect(sig.SENTENCES.fileIgnored).not.toMatch(/5555/);
  });

  test('a record naming this process or its parent: no pid, the self sentence', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: process.pid }, base);
    expect(plan(process.pid)).toEqual({ pid: null, notices: [sig.SENTENCES.self] });
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: process.ppid }, base);
    expect(plan(null)).toEqual({ pid: null, notices: [sig.SENTENCES.self] });
  });

  test('a record whose process is gone: no pid, the gone sentence', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(plan(4242, { kill: dead })).toEqual({ pid: null, notices: [sig.SENTENCES.gone] });
  });

  test('a refused record folder: no pid, one sentence naming the reason', () => {
    fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
    fs.writeFileSync(rec.recordsDir(), 'x');
    try {
      const p = plan(4242);
      expect(p.pid).toBeNull();
      expect(p.notices).toEqual([sig.refusedSentence('notFolder')]);
      expect(p.notices[0]).toMatch(/sent no signal/);
    } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
  });

  test('mergePlans: the pids to signal, the sentences once each', () => {
    const m = sig.mergePlans([{ pid: 1234, notices: ['a'] }, { pid: null, notices: ['a', 'b'] }, { pid: 1234, notices: [] }]);
    expect(m).toEqual({ pids: [1234], notices: ['a', 'b'] });
  });
});

describe('stopPlanned signals only planned (recorded) pids', () => {
  test('a planned pid is signalled after the grace window; nothing else', async () => {
    const kill = jest.fn(ALIVE);
    await sig.stopPlanned([{ pid: 4242, notices: [] }, { pid: null, notices: [] }], { graceMs: 0, pollMs: 1, deps: { kill, sleep: async () => {} } });
    expect(kill).toHaveBeenCalledWith(4242, 'SIGTERM');
    expect(kill.mock.calls.filter((c) => c[1] !== 0).map((c) => c[0])).toEqual([4242]);
  });

  test('no planned pid: no kill at all', async () => {
    const kill = jest.fn(ALIVE);
    await sig.stopPlanned([{ pid: null, notices: [] }], { graceMs: 0, deps: { kill } });
    expect(kill).not.toHaveBeenCalled();
  });
});

describe('census: every signal in src/ goes through the record', () => {
  const ROOT = path.join(__dirname, '..');
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return e.name === 'node_modules' ? [] : files(p); }
    return e.name.endsWith('.js') ? [p] : [];
  });
  const code = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
  // A signal helper may be called only here. Each entry names where its pid comes from.
  const SANCTIONED = {
    'src/utils/abort-coordinator.js': 'the helpers themselves',
    'src/utils/abort-signal.js': 'the abort bridge: pids from the user-level record only',
    'src/opencode-client.js': "close(): the engine handle's own pid, in memory from the SDK or a port query",
    'src/utils/lifecycle.js': "exit reaping: the in-memory server handle's pid",
    'src/utils/server-setup.js': 'a port holder found by an OS query, never a file',
  };
  const HELPER = /(?<![\w$])(waitThenKill|killPidBestEffort|killPidHard)\s*\(/g;
  const RAW = /process\.kill\s*\(\s*[^,()]+(?:\([^()]*\))?\s*,\s*([^)]+)\)/g;

  const all = ['src', 'electron', 'bin'].flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? files(path.join(ROOT, d)) : []));

  test('no file outside the sanctioned list calls a signal helper or sends a real signal', () => {
    const offenders = [];
    for (const f of all) {
      const r = rel(f); const text = code(f);
      if (SANCTIONED[r]) { continue; }
      if (HELPER.test(text)) { offenders.push(`${r}: helper`); }
      HELPER.lastIndex = 0;
      for (const m of text.matchAll(RAW)) { if (m[1].trim() !== '0') { offenders.push(`${r}: process.kill(.., ${m[1].trim()})`); } }
    }
    expect(offenders).toEqual([]);
  });

  test('every sanctioned file exists and still calls a helper or kill', () => {
    for (const r of Object.keys(SANCTIONED)) {
      const text = code(path.join(ROOT, r));
      expect(`${r}: ${/waitThenKill|killPid|process\.kill|kill\(/.test(text)}`).toBe(`${r}: true`);
    }
  });

  test("in the bridge, the only signal call takes pids from the plans, and a plan's pid comes only from lookupRecord", () => {
    const text = code(path.join(ROOT, 'src/utils/abort-signal.js'));
    expect(text.match(/waitThenKill\s*\(/g)).toHaveLength(1);
    expect(text).toMatch(/waitThenKill\(mergePlans\(plans\)\.pids, opts\)/);
    const pidSets = [...text.matchAll(/\bpid:\s*([^,}\n]+)/g)].map((m) => m[1].trim());
    expect(pidSets.every((v) => v === 'null' || v === 'found.pid')).toBe(true);
    expect(text).toMatch(/const found = lookupRecord\(/);
  });

  test('every stopPlanned call passes plans built by plansFor or planSignal in the same file', () => {
    const callers = all.filter((f) => rel(f) !== 'src/utils/abort-signal.js' && /stopPlanned\s*\(/.test(code(f)));
    expect(callers.map(rel).sort()).toEqual(['src/abort-process.js', 'src/council/abort-council.js', 'src/mcp-server.js']);
    for (const f of callers) {
      const text = code(f);
      for (const m of text.matchAll(/stopPlanned\s*\(([^)]*\)?)\)/g)) {
        const arg = m[1].trim();
        expect(`${rel(f)}: ${arg}`).toMatch(/: (plans|\[plan\])$/);
        const name = arg === 'plans' ? 'plans' : 'plan';
        expect(`${rel(f)}: ${new RegExp(`(const|let) ${name} = [^;]*(plansFor|planSignal)\\(`).test(text)}`).toBe(`${rel(f)}: true`);
      }
    }
  });

  test('no abort handler reads a signal helper directly any more', () => {
    for (const r of ['src/cli-handlers-abort.js', 'src/cli-abort-wave.js', 'src/council/abort-council.js', 'src/mcp-server.js']) {
      expect(`${r}: ${/waitThenKill|killPidBestEffort|killPidHard/.test(code(path.join(ROOT, r)))}`).toBe(`${r}: false`);
    }
  });
});
