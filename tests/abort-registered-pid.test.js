'use strict';
/**
 * Every abort path signals only a process amicus recorded itself, in the user-level record
 * (src/utils/process-record.js), never a pid read from a file inside the project. Rows per path: CLI
 * solo, CLI wave, CLI council, MCP solo, MCP wave, MCP council.
 *
 * process.kill is replaced by a recording mock for every test; every pid below is a fixture number and
 * never reaches a real kill. The record folder lives under the hermetic user-level folder the test run
 * pins (tests/setup/hermetic-config-dir.js).
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const rec = require('../src/utils/process-record');
const io = require('../src/utils/process-record-io');
const { SENTENCES, refusedSentence } = require('../src/utils/abort-signal');
const runState = require('../src/council/run-state');
const { handleAbort } = require('../src/cli-handlers');
const { handlers } = require('../src/mcp-server');

const FILE_PID = 61001; const REC_PID = 62002; const FILE_GO = 61003; const REC_GO = 62004;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let project; let killSpy; let errSpy; let logSpy; let decoy; let deadPids;
beforeEach(() => {
  process.env.AMICUS_ABORT_GRACE_MS = '20';
  deadPids = new Set();
  killSpy = jest.spyOn(process, 'kill').mockImplementation((pid, s) => {
    if (s === 0 && deadPids.has(pid)) { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; }
    return true;
  });
  errSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  project = tempRoot('apid-');
  decoy = null;
  fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
});
afterEach(async () => {
  await sleep(100); // let a fire-and-forget abort finish against the mock
  killSpy.mockRestore(); errSpy.mockRestore(); logSpy.mockRestore();
  jest.restoreAllMocks();
  try { if (fs.lstatSync(rec.recordsDir()).isSymbolicLink()) { fs.unlinkSync(rec.recordsDir()); } } catch { /* absent */ }
  if (decoy) { fs.rmSync(decoy, { recursive: true, force: true }); }
  delete process.env.AMICUS_ABORT_GRACE_MS;
  fs.rmSync(project, { recursive: true, force: true });
});

const sent = () => killSpy.mock.calls.filter((c) => c[1] !== 0).map((c) => c[0]);
const said = () => [...errSpy.mock.calls.map((c) => String(c[0])), ...logSpy.mock.calls.map((c) => c.join(' '))].join('\n');
const plant = (kind, id, pid, deps = {}) => rec.recordProcess({ kind, id, project, pid }, { readStart: () => null, ...deps });
const patchRecord = (kind, id, patch) => {
  const file = rec.recordFilePath(project, kind, id);
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf-8')), ...patch }), { mode: 0o600 });
};
const PLANNED = /amicus stops it/; // the MCP message when a signal is planned
// A record as if written during an earlier start of this machine.
const otherBoot = (r) => ({ boot: r.boot - 10 * 60_000, bootId: typeof r.bootId === 'string' ? 'another-boot-id' : null });
const OTHER_TOKEN = 'f'.repeat(32); // another machine's token
const readRecord = (kind, id) => JSON.parse(fs.readFileSync(rec.recordFilePath(project, kind, id), 'utf-8'));

function seedSession(id, meta) {
  const dir = path.join(project, '.claude', 'amicus_sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: id, status: 'running', createdAt: new Date().toISOString(), ...meta }));
}
function seedCouncil(id, pid) {
  const runDir = path.join(project, `council-${id}`);
  runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: id, status: 'running', stages: [], pid, createdAt: new Date().toISOString() });
  runState.writePointer(project, id, runDir);
}

// One entry per abort path: how to seed a running run whose file names `filePid`, the record kind, and how to abort it.
const PATHS = {
  'CLI solo': { kind: 'session', id: 'beef1001', seed: (p) => seedSession('beef1001', { pid: p }),
    abort: async () => { await handleAbort({ _: ['abort', 'beef1001'], cwd: project }); return said(); } },
  'CLI solo --json': { kind: 'session', id: 'beef1002', seed: (p) => seedSession('beef1002', { pid: p }),
    abort: async () => { await handleAbort({ _: ['abort', 'beef1002'], cwd: project, json: true }); return said(); } },
  'CLI wave': { kind: 'wave', id: 'cafe1001', seed: (p) => seedSession('cafe1001', { type: 'wave', legs: [], pid: p }),
    abort: async () => { await handleAbort({ _: ['abort', 'cafe1001'], cwd: project }); return said(); } },
  'CLI council': { kind: 'council', id: 'c0ffee01', seed: (p) => seedCouncil('c0ffee01', p),
    abort: async () => { await handleAbort({ _: ['abort', 'c0ffee01'], cwd: project }); await sleep(450); return said(); } },
  'MCP solo': { kind: 'session', id: 'beef2001', seed: (p) => seedSession('beef2001', { pid: p }),
    abort: async () => { const r = await handlers.amicus_abort({ taskId: 'beef2001' }, project); await sleep(450); return r.content.map((c) => c.text).join('\n'); } },
  'MCP wave': { kind: 'wave', id: 'cafe2001', seed: (p) => seedSession('cafe2001', { type: 'wave', legs: [], pid: p }),
    abort: async () => { const r = await handlers.amicus_abort({ taskId: 'cafe2001' }, project); await sleep(450); return r.content.map((c) => c.text).join('\n'); } },
  'MCP council': { kind: 'council', id: 'c0ffee02', seed: (p) => seedCouncil('c0ffee02', p),
    abort: async () => { const r = await handlers.amicus_abort({ taskId: 'c0ffee02' }, project); await sleep(450); return r.content.map((c) => c.text).join('\n'); } },
};

describe.each(Object.keys(PATHS))('%s', (name) => {
  const P = PATHS[name];

  test('a pid in the project file and no record: no signal, and the no-record sentence', async () => {
    P.seed(FILE_PID);
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(SENTENCES.none);
    expect(out).not.toMatch(PLANNED);
    expect(out).not.toMatch(/terminate shortly/);
  });

  test('a matching record: the recorded pid is signalled (and over MCP the message says a stop is planned)', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID);
    const out = await P.abort();
    expect(sent()).toEqual([REC_PID]);
    expect(out).not.toContain(SENTENCES.none);
    if (name.startsWith('MCP')) { expect(out).toMatch(PLANNED); }
  });

  test('a record older than the age limit: no signal, the over-age sentence', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID);
    patchRecord(P.kind, P.id, { seenAt: new Date(Date.now() - rec.MAX_AGE_MS - 60_000).toISOString() }); // not refreshed by its owner for over a day
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(SENTENCES.overAge);
    expect(out).not.toMatch(PLANNED);
  });

  test.each([['an earlier start of this machine', 'boot'], ['another machine (another token)', 'token'], ['a record with no token', 'none']])(
    'a record from %s whose pid is alive here: no signal, the unconfirmed sentence, the record kept', async (_n, how) => {
      P.seed(REC_PID); plant(P.kind, P.id, REC_PID);
      const r = readRecord(P.kind, P.id);
      patchRecord(P.kind, P.id, how === 'boot' ? otherBoot(r) : { token: how === 'token' ? OTHER_TOKEN : null });
      const out = await P.abort();
      expect(sent()).toEqual([]);
      expect(out).toContain(SENTENCES.unconfirmed);
      expect(out).not.toContain(SENTENCES.gone);
      expect(fs.existsSync(rec.recordFilePath(project, P.kind, P.id))).toBe(true);
    });

  test('a host name change alone: still signalled (the host name decides nothing)', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID);
    patchRecord(P.kind, P.id, { host: 'renamed-on-another-network' });
    await P.abort();
    expect(sent()).toEqual([REC_PID]);
  });

  test('a record from an earlier start of this machine whose pid is not running: no signal, the other-boot sentence, the record kept', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID); deadPids.add(REC_PID);
    patchRecord(P.kind, P.id, otherBoot(readRecord(P.kind, P.id)));
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(SENTENCES.otherBoot);
    expect(fs.existsSync(rec.recordFilePath(project, P.kind, P.id))).toBe(true);
  });

  test('a record naming the process running the abort: no signal, the self sentence', async () => {
    P.seed(process.pid); plant(P.kind, P.id, process.pid);
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(SENTENCES.self);
  });

  test('the start identity changes between the plan and the delayed signal: no signal', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID, { readStart: () => 'proc:1' });
    jest.spyOn(io, 'readStartIdentity').mockReturnValueOnce('proc:1').mockReturnValue('proc:2');
    await P.abort();
    expect(sent()).toEqual([]);
  });

  test("a record and a different file pid: the record's pid is signalled, the file's is ignored and said so", async () => {
    P.seed(FILE_PID); plant(P.kind, P.id, REC_PID);
    const out = await P.abort();
    expect(sent()).toEqual([REC_PID]);
    expect(out).toContain(SENTENCES.fileIgnored);
  });

  test('a record whose process is gone: no signal, the record is removed', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID); deadPids.add(REC_PID);
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(SENTENCES.gone);
    expect(fs.existsSync(rec.recordFilePath(project, P.kind, P.id))).toBe(false);
  });

  test('a record whose start identity no longer matches (pid reuse): no signal, the mismatch sentence', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID, { readStart: () => 'proc:1' });
    jest.spyOn(io, 'readStartIdentity').mockReturnValue('proc:2');
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(SENTENCES.mismatch);
  });

  test('a record folder that is a link to a local decoy: no signal, one sentence', async () => {
    P.seed(REC_PID); plant(P.kind, P.id, REC_PID);
    decoy = tempRoot('apid-decoy-');
    fs.cpSync(rec.recordsDir(), decoy, { recursive: true });
    fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
    fs.symlinkSync(decoy, rec.recordsDir(), 'junction');
    const out = await P.abort();
    expect(sent()).toEqual([]);
    expect(out).toContain(refusedSentence('link'));
  });

  test('a record folder that cannot be read as a folder: no signal, one sentence', async () => {
    P.seed(REC_PID);
    fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
    fs.writeFileSync(rec.recordsDir(), 'x');
    try {
      const out = await P.abort();
      expect(sent()).toEqual([]);
      expect(out).toContain(refusedSentence('notFolder'));
    } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
  });
});

describe('the wave engine (goPid)', () => {
  test.each(['CLI', 'MCP'])("%s: the engine is signalled from its own record, never from the wave file's goPid", async (via) => {
    seedSession('cafe3001', { type: 'wave', legs: [], pid: REC_PID, goPid: FILE_GO });
    plant('wave', 'cafe3001', REC_PID); plant('wave-engine', 'cafe3001', REC_GO);
    if (via === 'CLI') { await handleAbort({ _: ['abort', 'cafe3001'], cwd: project }); }
    else { await handlers.amicus_abort({ taskId: 'cafe3001' }, project); await sleep(450); }
    expect(sent().sort()).toEqual([REC_PID, REC_GO].sort());
  });

  test('a goPid in the wave file and no engine record: the engine is not signalled', async () => {
    seedSession('cafe3002', { type: 'wave', legs: [], pid: REC_PID, goPid: FILE_GO });
    plant('wave', 'cafe3002', REC_PID);
    const r = await handlers.amicus_abort({ taskId: 'cafe3002' }, project); await sleep(450);
    expect(sent()).toEqual([REC_PID]);
    expect(r.content[0].text).toContain(SENTENCES.none);
  });
});

describe('the kind of process is taken from the records, never from the type in the project file', () => {
  test.each(['CLI', 'MCP'])('%s: a session whose file says it is a wave: its recorded session process is signalled', async (via) => {
    seedSession('beef8001', { type: 'wave', legs: [], pid: FILE_PID });
    plant('session', 'beef8001', REC_PID);
    if (via === 'CLI') { await handleAbort({ _: ['abort', 'beef8001'], cwd: project }); }
    else { await handlers.amicus_abort({ taskId: 'beef8001' }, project); await sleep(450); }
    expect(sent()).toEqual([REC_PID]);
  });

  test.each(['CLI', 'MCP'])('%s: a wave whose file names no type: its recorded wave process and engine are signalled', async (via) => {
    seedSession('cafe8002', { pid: FILE_PID });
    plant('wave', 'cafe8002', REC_PID); plant('wave-engine', 'cafe8002', REC_GO);
    if (via === 'CLI') { await handleAbort({ _: ['abort', 'cafe8002'], cwd: project }); }
    else { await handlers.amicus_abort({ taskId: 'cafe8002' }, project); await sleep(450); }
    expect(sent().sort()).toEqual([REC_PID, REC_GO].sort());
  });
});

describe('two machines sharing a synced config folder (two token folders, one config folder)', () => {
  test('neither signals nor deletes the other machine\'s records', async () => {
    const tokA = tempRoot('apid-tokA-'); const tokB = tempRoot('apid-tokB-');
    const saved = process.env.AMICUS_MACHINE_TOKEN_DIR;
    try {
      process.env.AMICUS_MACHINE_TOKEN_DIR = tokA; // machine A starts a run
      seedSession('beefa101', { pid: REC_PID }); plant('session', 'beefa101', REC_PID);
      process.env.AMICUS_MACHINE_TOKEN_DIR = tokB; // machine B starts one
      seedSession('beefb101', { pid: FILE_PID }); plant('session', 'beefb101', FILE_PID);
      // B aborts A's run; A aborts B's run
      const r = await handlers.amicus_abort({ taskId: 'beefa101' }, project); await sleep(450);
      expect(r.content.map((c) => c.text).join('')).toContain(SENTENCES.unconfirmed);
      process.env.AMICUS_MACHINE_TOKEN_DIR = tokA;
      await handleAbort({ _: ['abort', 'beefb101'], cwd: project });
      expect(said()).toContain(SENTENCES.unconfirmed);
      rec.pruneRecords({ kill: () => true });
      process.env.AMICUS_MACHINE_TOKEN_DIR = tokB; rec.pruneRecords({ kill: () => true });
      expect(sent()).toEqual([]);
      expect(fs.existsSync(rec.recordFilePath(project, 'session', 'beefa101'))).toBe(true);
      expect(fs.existsSync(rec.recordFilePath(project, 'session', 'beefb101'))).toBe(true);
    } finally {
      process.env.AMICUS_MACHINE_TOKEN_DIR = saved;
      fs.rmSync(tokA, { recursive: true, force: true }); fs.rmSync(tokB, { recursive: true, force: true });
    }
  });
});

describe('no machine token, and none can be created', () => {
  test('the run starts with the warning that abort cannot stop it, and abort sends no signal', async () => {
    const saved = process.env.AMICUS_MACHINE_TOKEN_DIR;
    const blocker = path.join(project, 'blocker'); fs.writeFileSync(blocker, 'x');
    process.env.AMICUS_MACHINE_TOKEN_DIR = path.join(blocker, 'tok');
    try {
      const { createSessionMetadata } = require('../src/sidecar/start-metadata');
      createSessionMetadata('beefc101', project, { model: 'm', prompt: 'p', noUi: true });
      expect(said()).toContain(`Warning: ${SENTENCES.unrecorded}`);
      seedSession('beefc101', { pid: REC_PID });
      const r = await handlers.amicus_abort({ taskId: 'beefc101' }, project); await sleep(450);
      expect(sent()).toEqual([]);
      expect(r.content.map((c) => c.text).join('')).toContain(SENTENCES.none);
    } finally { process.env.AMICUS_MACHINE_TOKEN_DIR = saved; }
  });
});

describe('a resumed session whose original is still alive', () => {
  test.each(['CLI', 'MCP'])('%s: abort stops both recorded processes (session and resume)', async (via) => {
    seedSession('beef9001', { pid: REC_PID });
    plant('session', 'beef9001', FILE_PID); plant('resume', 'beef9001', REC_PID);
    if (via === 'CLI') { await handleAbort({ _: ['abort', 'beef9001'], cwd: project }); }
    else { await handlers.amicus_abort({ taskId: 'beef9001' }, project); await sleep(450); }
    expect(sent().sort()).toEqual([FILE_PID, REC_PID].sort());
  });
});

describe('the CLI narration when a record goes with its run during the grace period', () => {
  test('says the record went with its run, not that it disagrees', async () => {
    seedSession('beef9101', { pid: REC_PID }); plant('session', 'beef9101', REC_PID);
    let probes = 0;
    killSpy.mockImplementation((pid, s) => {
      if (s === 0 && pid === REC_PID && ++probes === 2) { rec.removeOwnRecords(); fs.rmSync(rec.recordFilePath(project, 'session', 'beef9101'), { force: true }); }
      return true;
    }); // alive throughout; the record goes (its run ended) after the plan and before the signal
    await handleAbort({ _: ['abort', 'beef9101'], cwd: project });
    expect(sent()).toEqual([]);
    expect(said()).toMatch(/record of process \d+ was removed during the grace period \(its run ended\)/);
    expect(said()).not.toMatch(/no longer matches/);
  });
});

describe('a file value that is no pid', () => {
  test.each([['x'], [0], [false]])('pid %p and no record: no signal and nothing said about a process', async (v) => {
    seedSession('beef8101', { pid: v });
    const r = await handlers.amicus_abort({ taskId: 'beef8101' }, project); await sleep(100);
    expect(sent()).toEqual([]);
    expect(r.content[0].text).not.toContain(SENTENCES.none);
  });
});

describe('a session found through the user-level index under another project', () => {
  test.each(['CLI', 'MCP'])('%s: the record kept for the project that holds the session is the one used', async (via) => {
    const other = tempRoot('apid-other-');
    try {
      const dir = path.join(other, '.claude', 'amicus_sessions', 'beef7001');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'beef7001', status: 'running', pid: REC_PID }));
      require('../src/utils/session-index').recordSession('beef7001', other);
      rec.recordProcess({ kind: 'session', id: 'beef7001', project: other, pid: REC_PID }, { readStart: () => null });
      if (via === 'CLI') { await handleAbort({ _: ['abort', 'beef7001'], cwd: project }); }
      else { await handlers.amicus_abort({ taskId: 'beef7001' }, project); await sleep(450); }
      expect(sent()).toEqual([REC_PID]);
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });
});

describe('results never echo a value from a project file', () => {
  test('a planted pid with control characters never reaches the output', async () => {
    seedSession('beef4001', { pid: '\u001b]0;x\u0007' });
    await handleAbort({ _: ['abort', 'beef4001'], cwd: project });
    expect(said()).not.toContain('\u001b');
    const r = await handlers.amicus_abort({ taskId: 'beef4001' }, project);
    expect(r.content.map((c) => c.text).join('')).not.toContain('\u001b');
    expect(sent()).toEqual([]);
  });
});

describe('m-a: a record for this id that cannot be used is reported, never passed over', () => {
  test.each(['CLI', 'MCP'])('%s: only a hard-linked record: the could-not-read-safely sentence, no signal', async (via) => {
    seedSession('beefe001', { pid: REC_PID }); plant('session', 'beefe001', REC_PID);
    fs.linkSync(rec.recordFilePath(project, 'session', 'beefe001'), path.join(project, 'twin'));
    let out;
    if (via === 'CLI') { await handleAbort({ _: ['abort', 'beefe001'], cwd: project }); out = said(); }
    else { const r = await handlers.amicus_abort({ taskId: 'beefe001' }, project); await sleep(100); out = r.content.map((c) => c.text).join(''); }
    expect(sent()).toEqual([]);
    expect(out).toContain(refusedSentence('link'));
    expect(out).not.toContain(SENTENCES.none);
  });

  test('CLI: when a refused record exists, the narration never says a record went with its run', async () => {
    seedSession('beefe002', { pid: REC_PID }); plant('session', 'beefe002', REC_PID);
    rec.recordProcess({ kind: 'launch', id: 'beefe002', project, pid: FILE_PID }, { readStart: () => null });
    const lf = rec.recordFilePath(project, 'launch', 'beefe002', String(FILE_PID));
    fs.writeFileSync(lf, JSON.stringify({ ...JSON.parse(fs.readFileSync(lf, 'utf-8')), start: 5 }), { mode: 0o600 });
    let probes = 0;
    killSpy.mockImplementation((pid, s) => {
      if (s === 0 && pid === REC_PID && ++probes === 2) { fs.rmSync(rec.recordFilePath(project, 'session', 'beefe002'), { force: true }); }
      return true;
    });
    await handleAbort({ _: ['abort', 'beefe002'], cwd: project });
    expect(sent()).toEqual([]);
    expect(said()).not.toMatch(/its run ended/);
  });
});
