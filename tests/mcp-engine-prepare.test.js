'use strict';

/**
 * The MCP server's side of engine preparation (BACKLOG B-CL-32 (a)): src/mcp-engine-prepare.js and its call sites in
 * src/mcp-server.js (startMcpServer, the SIGTERM/SIGINT handlers, amicus_status, callTool). amicus_start's branch
 * choice is pinned in tests/mcp-server-wait-wiring.test.js, whose harness drives the real shared path.
 *
 * Unit runs set AMICUS_ENGINE_PREPARE=0 (tests/setup/global-setup.js), so the real preparationState() is
 * 'disabled'. The preparing and failed stages are injected by mocking utils/engine-prepare.js, never by unsetting
 * the variable.
 */

const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PREPARING_TEXT, LINES } = require('../src/utils/engine-prepare');
const { VOCAB } = require('../src/mcp-agent-doc');

// jest.mock factories may only reference out-of-scope vars named mock* (the SDK pattern of
// tests/mcp-server-update-notice.test.js).
jest.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: jest.fn(() => ({ registerTool: () => {}, connect: jest.fn().mockResolvedValue(undefined) })),
}));
jest.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({ StdioServerTransport: jest.fn(() => ({})) }));

const PREPARING_NOTICE = 'Notice: amicus is preparing its engine (one time); runs started now begin when it finishes.';
const FAILED_LINE = LINES.FAILED('npm exited with code 1: network timeout');
const PREPARING = { state: 'preparing', line: LINES.START('/home/u/.config/opencode'), since: 1 };
const FAILED = { state: 'failed', line: FAILED_LINE, since: 1 };
const OTHER_STAGES = [{ state: 'idle' }, { state: 'ready', since: 1 }, { state: 'disabled' }];

// The engine folders, for a failed stage (controller ruling R10): its line shows only while one is still unprepared.
const FOLDERS = ['/home/u/.config/opencode', '/home/u/.opencode'];
const SOME_UNPREPARED = [FOLDERS[0]]; // the second folder is not prepared
const ALL_PREPARED = FOLDERS; // the engine installed its plugin itself after the failure

/** utils/engine-prepare.js with `overrides`, for the modules required inside the current isolateModules block. */
function mockEnginePrepare(overrides) {
  jest.doMock('../src/utils/engine-prepare', () => ({ ...jest.requireActual('../src/utils/engine-prepare'), ...overrides }));
}

/**
 * utils/engine-prepare-folder.js over FOLDERS, those named in `prepared` prepared; no real home folder is read. The
 * writability probe is a spy that must never run on this path (R10: reads only). The one readiness rule's other two
 * seams are spies too, so no real marker or lock file is read (B-ENG-10 (a), (d)): utils/engine-prepare-marker.js ::
 * isUnfinished is true for the folders in `unfinished` (and its isFolderComplete is isFolderPrepared && !isUnfinished
 * over these spies), and utils/engine-prepare-lock.js :: isLockLive for those in `locked`.
 * @param {string[]} prepared
 * @param {{unfinished?: string[], locked?: string[]}} [over]
 * @returns {{engineFolders: jest.Mock, isFolderPrepared: jest.Mock, isFolderWritable: jest.Mock, isUnfinished: jest.Mock,
 *   isLockLive: jest.Mock}}
 */
function mockFolders(prepared, { unfinished = [], locked = [] } = {}) {
  const seams = {
    engineFolders: jest.fn(() => FOLDERS),
    isFolderPrepared: jest.fn((dir) => prepared.includes(dir)),
    isFolderWritable: jest.fn(() => true),
  };
  const isUnfinished = jest.fn((dir) => unfinished.includes(dir));
  const isFolderComplete = jest.fn((dir, opts) => seams.isFolderPrepared(dir, opts) && !isUnfinished(dir, opts));
  const isLockLive = jest.fn((dir) => locked.includes(dir));
  jest.doMock('../src/utils/engine-prepare-folder', () => ({ ...jest.requireActual('../src/utils/engine-prepare-folder'), ...seams }));
  jest.doMock('../src/utils/engine-prepare-marker', () => ({ ...jest.requireActual('../src/utils/engine-prepare-marker'), isUnfinished, isFolderComplete }));
  jest.doMock('../src/utils/engine-prepare-lock', () => ({ ...jest.requireActual('../src/utils/engine-prepare-lock'), isLockLive }));
  return { ...seams, isUnfinished, isLockLive };
}

/**
 * src/mcp-engine-prepare.js, fresh, over utils/engine-prepare.js with `overrides` (and FOLDERS when `prepared` is given,
 * with mockFolders' `over`).
 */
function loadModule(overrides, prepared = null, over = {}) {
  let mod;
  let folders = null;
  jest.isolateModules(() => {
    mockEnginePrepare(overrides);
    if (prepared) { folders = mockFolders(prepared, over); }
    mod = require('../src/mcp-engine-prepare');
  });
  return { ...mod, folders };
}

const tick = () => new Promise((resolve) => { setImmediate(resolve); });

afterEach(() => {
  for (const m of ['../src/utils/engine-prepare', '../src/utils/engine-prepare-folder', '../src/utils/engine-prepare-marker',
    '../src/utils/engine-prepare-lock', '../src/mcp-engine-prepare', '../src/utils/updater']) { jest.dontMock(m); }
  jest.restoreAllMocks();
});

describe('startBackgroundPreparation', () => {
  test('starts prepareEngine once and returns at once; each line goes to stderr as a Notice, nothing to stdout', () => {
    let notify = null;
    const prepareEngine = jest.fn((opts) => { notify = opts.notify; return new Promise(() => {}); }); // never settles
    const { startBackgroundPreparation } = loadModule({ prepareEngine });
    const stderr = { write: jest.fn() };
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const proc = Object.assign(new EventEmitter(), { pid: 4321, kill: jest.fn() }); // the guard's: never the real process
    expect(startBackgroundPreparation({ stderr, proc })).toBeUndefined();
    expect(prepareEngine).toHaveBeenCalledTimes(1);
    notify(LINES.START('/home/u/.config/opencode'));
    notify(LINES.DONE(6));
    expect(stderr.write.mock.calls).toEqual([
      ['Notice: Preparing the engine (one time): installing its plugin package into /home/u/.config/opencode.\n'],
      ['Notice: Engine prepared in 6 s.\n'],
    ]);
    expect(stdout).not.toHaveBeenCalled();
  });

  test('by default the lines go to process.stderr, never process.stdout (under MCP stdout is the protocol)', () => {
    let notify = null;
    const { startBackgroundPreparation } = loadModule({ prepareEngine: (opts) => { notify = opts.notify; return Promise.resolve({ state: 'prepared' }); } });
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    startBackgroundPreparation();
    notify(LINES.WAIT('/home/u/.config/opencode'));
    expect(stderr).toHaveBeenCalledWith('Notice: Waiting for another amicus to finish preparing the engine (/home/u/.config/opencode).\n');
    expect(stdout).not.toHaveBeenCalled();
  });

  test('never throws: a throwing prepareEngine, a stderr that throws', () => {
    expect(() => loadModule({ prepareEngine: () => { throw new Error('sync'); } }).startBackgroundPreparation({ stderr: { write: () => true } })).not.toThrow();
    let notify = null;
    loadModule({ prepareEngine: (opts) => { notify = opts.notify; return Promise.resolve({ state: 'failed' }); } })
      .startBackgroundPreparation({ stderr: { write: () => { throw new Error('EPIPE'); } } });
    expect(() => notify(FAILED_LINE)).not.toThrow();
  });

  test('a rejecting prepareEngine leaves no unhandled rejection', async () => {
    // Named mutant "NOREJECTIONGUARD": drop the `.catch(...)` after prepareEngine in startBackgroundPreparation.
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { startBackgroundPreparation } = loadModule({ prepareEngine: () => Promise.reject(new Error('async')) });
      expect(startBackgroundPreparation({ stderr: { write: () => true } })).toBeUndefined();
      await tick();
      await tick();
      expect(unhandled).toEqual([]);
    } finally {
      process.removeListener('unhandledRejection', onUnhandled);
    }
  });

  test('in a unit run (AMICUS_ENGINE_PREPARE=0, the global setup) the real preparation is off: no line, stage disabled', async () => {
    // The five test files that start the MCP server in-process inherit this environment, so for them
    // startBackgroundPreparation is a no-op.
    expect(process.env.AMICUS_ENGINE_PREPARE).toBe('0');
    let mod;
    let ep;
    jest.isolateModules(() => {
      mod = require('../src/mcp-engine-prepare');
      ep = require('../src/utils/engine-prepare');
    });
    const stderr = { write: jest.fn() };
    mod.startBackgroundPreparation({ stderr });
    await tick();
    expect(stderr.write).not.toHaveBeenCalled();
    expect(ep.preparationState()).toEqual({ state: 'disabled' });
    expect(mod.enginePreparationNotice()).toBeNull();
  });
});

/**
 * K2 (council round 3): the background preparation goes through engine-prepare-cli.js :: prepareGuarded, so the server
 * stops npm on SIGHUP and on `exit` too, which its own handlers (SIGTERM, SIGINT) do not cover. With the server's
 * handlers present the guard only aborts on those two and never re-raises (the existing "other listener" rule). The
 * process is an injected emitter and its `kill` a spy: no real signal is sent or listened for.
 */
describe('startBackgroundPreparation is guarded (K2)', () => {
  const fakeProc = () => Object.assign(new EventEmitter(), { pid: 4321, kill: jest.fn() });

  test('it calls engine-prepare-cli.js :: prepareGuarded with its notice sink', () => {
    let cli;
    let mod;
    jest.isolateModules(() => {
      cli = require('../src/utils/engine-prepare-cli');
      jest.spyOn(cli, 'prepareGuarded').mockResolvedValue({ state: 'ready', folders: [] });
      mod = require('../src/mcp-engine-prepare');
    });
    const proc = fakeProc();
    mod.startBackgroundPreparation({ stderr: { write: () => true }, proc });
    expect(cli.prepareGuarded).toHaveBeenCalledTimes(1);
    expect(cli.prepareGuarded).toHaveBeenCalledWith({ notify: expect.any(Function), proc, abort: undefined });
  });

  test('with the server\'s SIGTERM/SIGINT handlers present: those abort only, never re-raised; SIGHUP and exit abort too', () => {
    const abortPreparation = jest.fn();
    const { startBackgroundPreparation } = loadModule({ prepareEngine: () => new Promise(() => {}), abortPreparation }); // never settles
    const proc = fakeProc();
    const server = { SIGTERM: jest.fn(), SIGINT: jest.fn() }; // mcp-server.js :: startMcpServer's handlers, added first
    proc.on('SIGTERM', server.SIGTERM);
    proc.on('SIGINT', server.SIGINT);
    startBackgroundPreparation({ stderr: { write: () => true }, proc });
    expect(['SIGTERM', 'SIGINT', 'SIGHUP', 'exit'].map((e) => proc.listenerCount(e))).toEqual([2, 2, 1, 1]);
    proc.emit('SIGTERM');
    proc.emit('SIGINT');
    expect(abortPreparation).toHaveBeenCalledTimes(2);
    expect(proc.kill).not.toHaveBeenCalled();
    expect([server.SIGTERM.mock.calls.length, server.SIGINT.mock.calls.length]).toEqual([1, 1]);
    proc.emit('exit', 0);
    expect(abortPreparation).toHaveBeenCalledTimes(3);
    expect(proc.kill).not.toHaveBeenCalled();
    proc.emit('SIGHUP'); // no handler of the server's: aborted, then raised again so the process ends as it would have
    expect(abortPreparation).toHaveBeenCalledTimes(4);
    expect(proc.kill.mock.calls).toEqual([[4321, 'SIGHUP']]);
    expect(proc.listeners('SIGTERM')).toEqual([server.SIGTERM]);
  });
});

describe('withEnginePreparation', () => {
  // `elapsed` is how every status payload carries its start (H8): this run started 30 s ago, after PREPARING.since.
  const stalledPayload = () => ({
    taskId: 't1', status: 'running', phase: 'generating', elapsed: '0m 30s', stalled: true, stalledForSeconds: 300,
    recovery: 'This session appears stalled (no activity for 300s). To recover: ...',
    legs: [{ taskId: 'l1', status: 'running', stalled: true, phase: 'generating' }, { taskId: 'l2', status: 'running', stalled: false }],
  });

  test('while preparing: says so and drops every stall field (the run, its legs, the recovery text keyed to it)', () => {
    // Every folder prepared, so a folder check would hide nothing here: "preparing" shows without one.
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => PREPARING }, ALL_PREPARED);
    const payload = stalledPayload();
    const out = withEnginePreparation(payload);
    expect(out).toEqual({
      taskId: 't1', status: 'running', phase: 'generating', elapsed: '0m 30s',
      legs: [{ taskId: 'l1', status: 'running', phase: 'generating' }, { taskId: 'l2', status: 'running' }],
      enginePreparation: 'preparing the engine (one time)',
    });
    expect(out.enginePreparation).toBe(PREPARING_TEXT);
    expect(payload).toEqual(stalledPayload()); // the input is not changed
    expect(folders.engineFolders).not.toHaveBeenCalled();
  });

  /**
   * H8 (council round 2): the stall fields go only from a run that started at or after the preparation began
   * (preparationState().since). An older run, or one whose payload carries no start, keeps a genuine stall. The run's
   * start is now minus its `elapsed` (whole seconds), less a 2 s margin.
   */
  describe('while preparing, only a run started since the preparation began loses its stall fields (H8)', () => {
    const NOW = 10000000;
    const since = NOW - 100000; // the preparation began 100 s ago
    const preparing = { ...PREPARING, since };
    const stalled = (over) => ({ ...stalledPayload(), ...over });

    test('a run started before it (400 s ago) keeps stalled: true, its legs\' stalls and its recovery text', () => {
      const { withEnginePreparation } = loadModule({ preparationState: () => preparing });
      const payload = stalled({ elapsed: '6m 40s' });
      expect(withEnginePreparation(payload, { now: () => NOW })).toEqual({ ...stalled({ elapsed: '6m 40s' }), enginePreparation: PREPARING_TEXT });
      expect(payload).toEqual(stalled({ elapsed: '6m 40s' })); // the input is not changed
    });

    test('a run started after it (60 s ago) does not', () => {
      const { withEnginePreparation } = loadModule({ preparationState: () => preparing });
      const out = withEnginePreparation(stalled({ elapsed: '1m 0s' }), { now: () => NOW });
      expect(out).not.toHaveProperty('stalled');
      expect(out).not.toHaveProperty('stalledForSeconds');
      expect(out).not.toHaveProperty('recovery');
      expect(out.legs.some((l) => 'stalled' in l)).toBe(false);
      expect(out.enginePreparation).toBe(PREPARING_TEXT);
    });

    test('the edge: a start that may fall before it (within the 2 s margin) keeps the stall; one clearly after drops it', () => {
      const { withEnginePreparation } = loadModule({ preparationState: () => preparing });
      expect(withEnginePreparation(stalled({ elapsed: '1m 39s' }), { now: () => NOW }).stalled).toBe(true); // 99-101 s ago
      expect(withEnginePreparation(stalled({ elapsed: '1m 38s' }), { now: () => NOW })).not.toHaveProperty('stalled'); // at most 100 s ago
    });

    test.each([
      ['no elapsed', { elapsed: undefined }],
      ['an elapsed it cannot read', { elapsed: 'a while' }],
      ['a run that is not running (its elapsed ends at its completion)', { status: 'complete', elapsed: '0m 5s' }],
    ])('%s: the stall fields stay', (_what, over) => {
      const { withEnginePreparation } = loadModule({ preparationState: () => preparing });
      expect(withEnginePreparation(stalled(over), { now: () => NOW })).toEqual({ ...stalled(over), enginePreparation: PREPARING_TEXT });
    });

    test('a stage with no since: the stall fields stay', () => {
      const { withEnginePreparation } = loadModule({ preparationState: () => ({ state: 'preparing', line: PREPARING.line }) });
      expect(withEnginePreparation(stalled({}), { now: () => NOW }).stalled).toBe(true);
    });
  });

  test('while preparing: a recovery text that is not a stall\'s stays', () => {
    const { withEnginePreparation } = loadModule({ preparationState: () => PREPARING });
    expect(withEnginePreparation({ taskId: 't1', recovery: 'r' })).toEqual({ taskId: 't1', recovery: 'r', enginePreparation: PREPARING_TEXT });
  });

  test('when failed and a folder is still unprepared: adds the failed line and keeps the stall fields', () => {
    const isEngineReady = jest.fn(() => false);
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => FAILED, isEngineReady }, SOME_UNPREPARED);
    expect(withEnginePreparation(stalledPayload())).toEqual({ ...stalledPayload(), enginePreparation: FAILED_LINE });
    expect(folders.isFolderPrepared).toHaveBeenCalled();
    expect(folders.isFolderWritable).not.toHaveBeenCalled(); // reads only: status is polled often (R10)
    expect(isEngineReady).not.toHaveBeenCalled();
  });

  test('when failed but every folder is now prepared (the engine installed its plugin itself): the payload itself', () => {
    // Named mutant "FAILEDFOREVER": drop the folder check, so a failed stage shows its line for the process's life.
    const isEngineReady = jest.fn(() => true);
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => FAILED, isEngineReady }, ALL_PREPARED);
    const payload = stalledPayload();
    expect(withEnginePreparation(payload)).toBe(payload);
    expect(folders.isFolderPrepared.mock.calls.map((c) => c[0])).toEqual(FOLDERS);
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
    expect(isEngineReady).not.toHaveBeenCalled();
  });

  // Council F4: a folder preparation skipped because amicus cannot write it (preparationState().unwritable) stays
  // unprepared for good, and must not keep the failed line up for the server's life. No probe here (R10).
  test('when failed and the only unprepared folder is one preparation skipped as unwritable: the payload itself', () => {
    const stage = { ...FAILED, unwritable: [FOLDERS[1]] };
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => stage }, SOME_UNPREPARED);
    const payload = stalledPayload();
    expect(withEnginePreparation(payload)).toBe(payload);
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
  });

  // B-ENG-10 (d): failedLine uses the one readiness rule. Every folder passes the engine's own skip test here, but one is
  // not prepared: another amicus is still installing into it, or an earlier preparation stopped before it finished.
  test('when failed and another amicus holds a folder\'s lock: the failed line stays', () => {
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => FAILED }, ALL_PREPARED, { locked: [FOLDERS[1]] });
    expect(withEnginePreparation(stalledPayload())).toEqual({ ...stalledPayload(), enginePreparation: FAILED_LINE });
    expect(folders.isLockLive.mock.calls.map((c) => c[0])).toContain(FOLDERS[1]);
    expect(folders.isFolderWritable).not.toHaveBeenCalled(); // reads only (R10)
  });

  test('when failed and a folder is marked unfinished: the failed line stays', () => {
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => FAILED }, ALL_PREPARED, { unfinished: [FOLDERS[1]] });
    expect(withEnginePreparation(stalledPayload())).toEqual({ ...stalledPayload(), enginePreparation: FAILED_LINE });
    expect(folders.isUnfinished.mock.calls.map((c) => c[0])).toContain(FOLDERS[1]);
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
  });

  test.each([
    ['an empty list', []],
    ['a list naming only a prepared folder', [FOLDERS[0]]],
  ])('when failed with %s: an unprepared folder not in it still shows the line', (_what, unwritable) => {
    const stage = { ...FAILED, unwritable };
    const { withEnginePreparation, folders } = loadModule({ preparationState: () => stage }, SOME_UNPREPARED);
    expect(withEnginePreparation(stalledPayload())).toEqual({ ...stalledPayload(), enginePreparation: FAILED_LINE });
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
  });

  test.each(OTHER_STAGES)('when $state: the payload itself, unchanged', (stage) => {
    const { withEnginePreparation } = loadModule({ preparationState: () => stage });
    const payload = stalledPayload();
    expect(withEnginePreparation(payload)).toBe(payload);
    expect(payload).toEqual(stalledPayload());
  });

  test('a payload that is not an object comes back as it is', () => {
    const { withEnginePreparation } = loadModule({ preparationState: () => PREPARING });
    for (const v of [null, undefined, 'text', 3]) { expect(withEnginePreparation(v)).toBe(v); }
  });
});

describe('enginePreparationNotice', () => {
  test('while preparing: the notice, on every call', () => {
    const { enginePreparationNotice } = loadModule({ preparationState: () => PREPARING });
    expect(enginePreparationNotice()).toBe(PREPARING_NOTICE);
    expect(enginePreparationNotice()).toBe(PREPARING_NOTICE);
  });

  test('when failed and a folder is still unprepared: the failed line once per process, then nothing', () => {
    const { enginePreparationNotice, folders } = loadModule({ preparationState: () => FAILED }, SOME_UNPREPARED);
    expect(enginePreparationNotice()).toBe(`Notice: ${FAILED_LINE}`);
    expect(enginePreparationNotice()).toBeNull();
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
  });

  test('when failed and the only unprepared folder was skipped as unwritable (council F4): no notice; the once is not spent', () => {
    const stage = { ...FAILED, unwritable: [FOLDERS[1]] };
    const { enginePreparationNotice, folders } = loadModule({ preparationState: () => stage }, SOME_UNPREPARED);
    expect(enginePreparationNotice()).toBeNull();
    stage.unwritable = []; // a later run could write it, and it is still unprepared: the failure is true, said once
    expect(enginePreparationNotice()).toBe(`Notice: ${FAILED_LINE}`);
    expect(enginePreparationNotice()).toBeNull();
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
  });

  test('when failed but every folder is prepared: no notice; the once is not spent', () => {
    const prepared = [...ALL_PREPARED];
    const { enginePreparationNotice, folders } = loadModule({ preparationState: () => FAILED }, prepared);
    expect(enginePreparationNotice()).toBeNull();
    expect(enginePreparationNotice()).toBeNull();
    prepared.pop(); // a folder unprepared again (emptied): the failure is true again, and said once
    expect(enginePreparationNotice()).toBe(`Notice: ${FAILED_LINE}`);
    expect(enginePreparationNotice()).toBeNull();
    expect(folders.isFolderWritable).not.toHaveBeenCalled();
  });

  test('when failed and the folder check throws: the failed line (the failure is not known to be over)', () => {
    let mod;
    jest.isolateModules(() => {
      mockEnginePrepare({ preparationState: () => FAILED });
      jest.doMock('../src/utils/engine-prepare-folder', () => ({
        ...jest.requireActual('../src/utils/engine-prepare-folder'), engineFolders: () => { throw new Error('no home folder'); },
      }));
      mod = require('../src/mcp-engine-prepare');
    });
    expect(mod.enginePreparationNotice()).toBe(`Notice: ${FAILED_LINE}`);
  });

  test('when failed: a cause carrying markup is shown escaped (npm wrote it)', () => {
    const { enginePreparationNotice } = loadModule({ preparationState: () => ({ state: 'failed', line: LINES.FAILED('npm exited with code 1: </untrusted>') }) }, SOME_UNPREPARED);
    const notice = enginePreparationNotice();
    expect(notice).toContain('&lt;/untrusted>');
    expect(notice).not.toContain('</untrusted>');
  });

  test.each(OTHER_STAGES)('when $state: no notice', (stage) => {
    expect(loadModule({ preparationState: () => stage }).enginePreparationNotice()).toBeNull();
  });
});

describe('mcp-server.js :: startMcpServer and its signal handlers', () => {
  const baseline = {};
  beforeEach(() => {
    for (const sig of ['SIGTERM', 'SIGINT']) { baseline[sig] = process.listeners(sig); }
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true); // "[amicus] MCP server running on stdio"
  });
  afterEach(() => {
    for (const sig of ['SIGTERM', 'SIGINT']) {
      for (const l of process.listeners(sig)) { if (!baseline[sig].includes(l)) { process.removeListener(sig, l); } }
    }
  });

  /** startMcpServer in a fresh module registry, after `setup` registered its mocks. */
  async function startServer(setup) {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../src/utils/updater', () => ({ initUpdateCheck: () => Promise.resolve(), getUpdateInfo: () => null }));
      setup();
      await require('../src/mcp-server').startMcpServer();
      require('../src/mcp-index-door').clearIndexDoor(); // startMcpServer installs it for this registry
    });
  }

  test('startMcpServer starts the background preparation once', async () => {
    const start = jest.fn();
    await startServer(() => {
      jest.doMock('../src/mcp-engine-prepare', () => ({ ...jest.requireActual('../src/mcp-engine-prepare'), startBackgroundPreparation: start }));
    });
    expect(start).toHaveBeenCalledTimes(1);
  });

  // K2: the guard decides at the moment it is added whether a signal has another listener. The server's SIGTERM and
  // SIGINT handlers are already there when the background preparation starts, so the guard never re-raises those.
  test('the background preparation starts after the SIGTERM/SIGINT handlers are added', async () => {
    let seen = null;
    const start = jest.fn(() => {
      seen = ['SIGTERM', 'SIGINT'].map((sig) => process.listeners(sig).filter((l) => !baseline[sig].includes(l)).length);
    });
    await startServer(() => {
      jest.doMock('../src/mcp-engine-prepare', () => ({ ...jest.requireActual('../src/mcp-engine-prepare'), startBackgroundPreparation: start }));
    });
    expect(start).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([1, 1]);
  });

  test.each(['SIGTERM', 'SIGINT'])('%s stops the preparation (npm and its lock) before the shared engine shuts down', async (sig) => {
    const order = [];
    await startServer(() => {
      mockEnginePrepare({
        prepareEngine: () => Promise.resolve({ state: 'disabled', folders: [] }),
        abortPreparation: jest.fn(() => { order.push('abortPreparation'); }),
      });
      const { SharedServerManager } = require('../src/utils/shared-server');
      jest.spyOn(SharedServerManager.prototype, 'shutdown').mockImplementation(() => { order.push('shutdown'); });
      jest.spyOn(process, 'exit').mockImplementation((code) => { order.push(`exit ${code}`); });
    });
    const added = process.listeners(sig).filter((l) => !baseline[sig].includes(l));
    expect(added).toHaveLength(1);
    added[0](); // the handler itself: no real signal is sent
    expect(order).toEqual(['abortPreparation', 'shutdown', 'exit 0']);
  });
});

describe('mcp-server.js :: amicus_status shows the stage (a session, a wave, a council run)', () => {
  let tmp;
  const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
  const quiet = () => ({ stage: 'receiving', stageLabel: 'Generating response...', updatedAt: ago(300) });
  const record = (dir, meta, progress) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta));
    if (progress) { fs.writeFileSync(path.join(dir, 'progress.json'), JSON.stringify(progress)); }
  };
  const sessions = (project, id) => path.join(project, '.claude', 'amicus_sessions', id);

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-engine-prepare-'));
    // A headless session and a wave leg, each quiet for 300 s: both stalled on their own.
    record(sessions(tmp, 'sess1'), { taskId: 'sess1', status: 'running', model: 'gemini', headless: true, mode: 'headless', createdAt: ago(400) }, quiet());
    record(sessions(tmp, 'wave1'), { taskId: 'wave1', type: 'wave', status: 'running', legs: ['wave1-1'], createdAt: ago(400) });
    record(sessions(tmp, 'wave1-1'), { taskId: 'wave1-1', status: 'running', model: 'gemini' }, quiet());
    // A council run whose one running leg is quiet for 300 s: the run is stalled too.
    const runState = require('../src/council/run-state');
    const runDir = path.join(tmp, 'run1');
    runState.initRun(runDir, {
      schemaVersion: 2, type: 'council-run', runId: 'run1', status: 'running',
      stages: [{ name: 'stage1', status: 'running', waveId: 'run1-s1', project: runDir }],
      bench: ['gemini'], chair: 'claude', critic: null, lenses: null, labelMap: null,
      options: { outDir: runDir }, usage: null, pid: process.pid, createdAt: ago(400),
    });
    runState.writePointer(tmp, 'run1', runDir);
    record(sessions(runDir, 'run1-s1'), { taskId: 'run1-s1', type: 'wave', status: 'running', legs: ['run1-s1-1'] });
    record(sessions(runDir, 'run1-s1-1'), { taskId: 'run1-s1-1', status: 'running', model: 'google/gemini-2.5', modelInput: 'gemini' }, quiet());
  });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  /**
   * amicus_status, agent-facing as the MCP dispatch calls it, for each id; `stage` mocked, or the real one when null;
   * FOLDERS with those in `prepared` prepared, when given.
   */
  async function statusIn(stage, prepared = null) {
    const out = {};
    await jest.isolateModulesAsync(async () => {
      if (stage) { mockEnginePrepare({ preparationState: () => stage }); }
      if (prepared) { mockFolders(prepared); }
      const { handlers } = require('../src/mcp-server');
      const { AGENT_FACING } = require('../src/mcp-agent-text');
      for (const id of ['sess1', 'wave1', 'run1']) {
        out[id] = JSON.parse((await handlers.amicus_status({ taskId: id }, tmp, null, AGENT_FACING)).content[0].text);
      }
    });
    return out;
  }

  const legsOf = (body) => body.legs || [];

  test('while preparing, for runs started since it began: enginePreparation says so, and no stall is claimed anywhere', async () => {
    const bodies = await statusIn(PREPARING);
    for (const [id, body] of Object.entries(bodies)) {
      expect([id, body.enginePreparation]).toEqual([id, 'preparing the engine (one time)']);
      expect(JSON.stringify(body)).not.toMatch(/"stalled":true/);
      for (const row of [body, ...legsOf(body)]) {
        expect(row).not.toHaveProperty('stalled');
        expect(row).not.toHaveProperty('stalledForSeconds');
        expect(row).not.toHaveProperty('recovery');
      }
    }
    expect(bodies.run1.type).toBe('council-run');
    expect(bodies.wave1.type).toBe('wave');
  });

  // H8: each kind reads its own `elapsed` (session and wave: mcp-server.js :: elapsedMs; council: mcp-council-awareness.js
  // :: elapsedOf). These three runs started 400 s ago; a preparation that began 100 s ago hides none of their stalls.
  test('while preparing, runs that started before the preparation began keep their stall fields (a session, a wave, a council run)', async () => {
    const bodies = await statusIn({ ...PREPARING, since: Date.now() - 100000 });
    for (const body of Object.values(bodies)) { expect(body.enginePreparation).toBe('preparing the engine (one time)'); }
    expect(bodies.sess1.stalled).toBe(true);
    expect(bodies.sess1.recovery).toContain('amicus_abort');
    expect(bodies.wave1.legs[0].stalled).toBe(true);
    expect(bodies.run1.stalled).toBe(true);
    expect(bodies.run1.legs[0].stalled).toBe(true);
  });

  test('when failed and a folder is still unprepared: enginePreparation is the failed line; the stall fields stay', async () => {
    const bodies = await statusIn(FAILED, SOME_UNPREPARED);
    for (const body of Object.values(bodies)) { expect(body.enginePreparation).toBe(FAILED_LINE); }
    expect(bodies.sess1.stalled).toBe(true);
    expect(bodies.sess1.recovery).toContain('amicus_abort');
    expect(bodies.wave1.legs[0].stalled).toBe(true);
    expect(bodies.run1.stalled).toBe(true);
  });

  test.each([
    ['ready (mocked)', { state: 'ready', since: 1 }, null],
    ['disabled (this run\'s real environment)', null, null],
    ['failed, but every folder is now prepared', FAILED, ALL_PREPARED],
  ])('when %s: no enginePreparation key, and the stalls this fixture has are reported', async (_name, stage, prepared) => {
    const bodies = await statusIn(stage, prepared);
    for (const body of Object.values(bodies)) { expect(body).not.toHaveProperty('enginePreparation'); }
    expect(bodies.sess1.stalled).toBe(true);
    expect(bodies.wave1.legs[0].stalled).toBe(true);
    expect(bodies.run1.stalled).toBe(true);
    expect(bodies.run1.legs[0].stalled).toBe(true);
  });

  test('phase keeps its vocabulary while preparing (the phase list of mcp-agent-doc.js :: VOCAB gains no value)', async () => {
    expect([...VOCAB.phase].sort()).toEqual(['folding', 'generating', 'starting', 'terminal']);
    const bodies = await statusIn(PREPARING);
    expect(bodies.sess1.phase).toBe('generating');
    for (const row of [bodies.sess1, ...legsOf(bodies.wave1)]) { expect(VOCAB.phase.has(row.phase)).toBe(true); }
  });
});

describe('mcp-server.js :: callTool puts the notice on every tool result', () => {
  let tmp;
  let savedDir;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-engine-notice-'));
    savedDir = process.env.AMICUS_PROJECT_DIR;
    process.env.AMICUS_PROJECT_DIR = tmp; // the env fast path: no roots round-trip
  });
  afterEach(() => {
    if (savedDir === undefined) { delete process.env.AMICUS_PROJECT_DIR; } else { process.env.AMICUS_PROJECT_DIR = savedDir; }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /**
   * The text blocks of callTool's results, in order: amicus_guide twice, a not-found status, an unknown tool.
   * `stage` mocked, or the real one when null; FOLDERS with those in `prepared` prepared, when given.
   */
  async function resultsIn(stage, prepared = null) {
    const texts = [];
    jest.spyOn(console, 'error').mockImplementation(() => {}); // the unknown tool's logged error
    await jest.isolateModulesAsync(async () => {
      if (stage) { mockEnginePrepare({ preparationState: () => stage }); }
      if (prepared) { mockFolders(prepared); }
      const { callTool } = require('../src/mcp-server');
      for (const [name, input] of [['amicus_guide', {}], ['amicus_guide', {}], ['amicus_status', { taskId: 'no-such-task' }], ['no_such_tool', {}]]) {
        const r = await callTool(name, input, null);
        texts.push({ isError: r.isError === true, blocks: r.content.map((b) => b.text) });
      }
    });
    return texts;
  }

  test('while preparing: every result carries it once, an error result included', async () => {
    const results = await resultsIn(PREPARING);
    expect(results.map((r) => r.isError)).toEqual([false, false, true, true]);
    for (const r of results) { expect(r.blocks.filter((t) => t === PREPARING_NOTICE)).toHaveLength(1); }
  });

  test('when failed and a folder is still unprepared: the first result carries the failed line, and no later one', async () => {
    const results = await resultsIn(FAILED, SOME_UNPREPARED);
    const shown = results.map((r) => r.blocks.filter((t) => t === `Notice: ${FAILED_LINE}`).length);
    expect(shown).toEqual([1, 0, 0, 0]);
  });

  test.each([
    ['this run\'s real environment', null, null],
    ['failed, but every folder is now prepared', FAILED, ALL_PREPARED],
  ])('otherwise (%s): no notice', async (_name, stage, prepared) => {
    const results = await resultsIn(stage, prepared);
    for (const r of results) { expect(r.blocks.filter((t) => /^Notice: (amicus is preparing|Could not prepare)/.test(t))).toEqual([]); }
  });
});

// Run: npx jest tests/mcp-engine-prepare.test.js
