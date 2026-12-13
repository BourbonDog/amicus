// tests/opencode-client-engine-prepare.test.js
'use strict';

/**
 * opencode-client.js :: startServer prepares the engine first, visibly, through
 * utils/engine-prepare-cli.js :: prepareBeforeEngineStart (seam: options._prepareEngine).
 */
const EventEmitter = require('events');
const cli = require('../src/utils/engine-prepare-cli');
const { LINES } = require('../src/utils/engine-prepare');
const { logger } = require('../src/utils/logger');
const { startServer } = require('../src/opencode-client');

let writes;
let events;
let savedBase;
beforeEach(() => {
  savedBase = process.env.ANTHROPIC_BASE_URL; // an ambient host-form value prints its own notice
  delete process.env.ANTHROPIC_BASE_URL;
  cli._resetForTests();
  writes = [];
  events = [];
  jest.spyOn(process.stderr, 'write').mockImplementation((s) => { writes.push(String(s)); events.push(`stderr:${String(s)}`); return true; });
  jest.spyOn(logger, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  if (savedBase === undefined) { delete process.env.ANTHROPIC_BASE_URL; } else { process.env.ANTHROPIC_BASE_URL = savedBase; }
});

function start(prepare) {
  return startServer({
    _hasOpencodeBinary: () => true,
    _prepareEngine: prepare,
    _createOpencodeServer: async () => { events.push('create'); return { url: 'http://x', close() {} }; },
    _createClient: async () => ({}),
  });
}

describe('startServer prepares the engine first', () => {
  // The stub yields to the event loop (as npm does) before DONE, so only an AWAITED preparation puts DONE
  // before `create`: without the `await` in opencode-client.js :: startServer the engine would start while
  // npm runs, and the two installers would race in one folder (final review I3).
  it('awaits the preparation: START and DONE in order, both before the engine is created', async () => {
    await start(async ({ notify }) => {
      notify(LINES.START('/x'));
      await new Promise((r) => { setImmediate(r); });
      notify(LINES.DONE(6));
      return { state: 'prepared' };
    });
    expect(writes).toEqual([
      'Notice: Preparing the engine (one time): installing its plugin package into /x.\n',
      'Notice: Engine prepared in 6 s.\n',
    ]);
    expect(events).toEqual([`stderr:Notice: ${LINES.START('/x')}\n`, `stderr:Notice: ${LINES.DONE(6)}\n`, 'create']);
  });

  it('prints nothing when the engine is ready', async () => {
    await start(async () => ({ state: 'ready' }));
    expect(writes).toEqual([]);
    expect(events).toEqual(['create']);
  });

  it('still starts the engine when preparation rejects', async () => {
    await expect(start(async () => { throw new Error('boom'); })).resolves.toBeDefined();
    expect(events).toEqual(['create']);
  });
});

describe('prepareBeforeEngineStart', () => {
  it('prints the same line once per process but logs it every time', async () => {
    const prepare = async ({ notify }) => { notify('same'); notify('same'); };
    await cli.prepareBeforeEngineStart({ prepare });
    await cli.prepareBeforeEngineStart({ prepare });
    expect(writes).toEqual(['Notice: same\n']);
    expect(logger.warn).toHaveBeenCalledTimes(4);
    expect(logger.warn).toHaveBeenCalledWith('Notice: same');
  });

  it('survives a dead stderr and a dead logger', async () => {
    process.stderr.write.mockImplementation(() => { throw new Error('EPIPE'); });
    logger.warn.mockImplementation(() => { throw new Error('dead'); });
    await expect(cli.prepareBeforeEngineStart({ prepare: async ({ notify }) => notify('x') })).resolves.toBeUndefined();
  });

  it('swallows a synchronous throw from the preparer', async () => {
    await expect(cli.prepareBeforeEngineStart({ prepare: () => { throw new Error('sync'); } })).resolves.toBeUndefined();
  });
});

/**
 * H4 (council round 2): a CLI process told to end while it prepares stops npm first (abortPreparation), on SIGTERM,
 * SIGINT, SIGHUP and `exit`. The process is an injected emitter (`proc`) and `kill` a spy: no real signal is sent or
 * listened for.
 */
describe('prepareBeforeEngineStart stops npm when the process is told to end (H4)', () => {
  const EVENTS = ['SIGTERM', 'SIGINT', 'SIGHUP', 'exit'];
  const fakeProc = () => Object.assign(new EventEmitter(), { pid: 4321, kill: jest.fn() });
  const counts = (proc) => EVENTS.map((e) => proc.listenerCount(e));

  it('listens only while preparing, and removes every listener when it settles (resolved, rejected or thrown)', async () => {
    for (const settle of [async () => ({ state: 'ready' }), async () => { throw new Error('boom'); }, () => { throw new Error('sync'); }]) {
      const proc = fakeProc();
      let during;
      await cli.prepareBeforeEngineStart({ proc, abort: jest.fn(), prepare: (o) => { during = counts(proc); return settle(o); } });
      expect(during).toEqual([1, 1, 1, 1]);
      expect(counts(proc)).toEqual([0, 0, 0, 0]);
    }
  });

  it.each(['SIGTERM', 'SIGINT', 'SIGHUP'])('%s with no other listener: abortPreparation, then ours removed and the signal re-raised', async (sig) => {
    const proc = fakeProc();
    const order = [];
    const abort = jest.fn(() => { order.push('abort'); });
    proc.kill.mockImplementation((pid, s) => { order.push(`kill ${pid} ${s} (listeners: ${counts(proc).join(',')})`); });
    await cli.prepareBeforeEngineStart({ proc, abort, prepare: async () => { proc.emit(sig); return { state: 'failed' }; } });
    expect(order).toEqual(['abort', `kill 4321 ${sig} (listeners: 0,0,0,0)`]);
  });

  it('a signal another listener already handles (the council run\'s): abortPreparation only, no re-raise; the other listener stays', async () => {
    const proc = fakeProc();
    const theirs = jest.fn();
    proc.on('SIGINT', theirs);
    const abort = jest.fn();
    let during;
    await cli.prepareBeforeEngineStart({ proc, abort, prepare: async () => { proc.emit('SIGINT'); during = counts(proc); return { state: 'failed' }; } });
    expect(abort).toHaveBeenCalledTimes(1);
    expect(theirs).toHaveBeenCalledTimes(1);
    expect(proc.kill).not.toHaveBeenCalled();
    expect(during).toEqual([1, 2, 1, 1]); // ours is kept until the preparation settles
    expect(proc.listeners('SIGINT')).toEqual([theirs]);
  });

  it('exit: abortPreparation, and nothing is re-raised', async () => {
    const proc = fakeProc();
    const abort = jest.fn();
    await cli.prepareBeforeEngineStart({ proc, abort, prepare: async () => { proc.emit('exit', 0); return { state: 'failed' }; } });
    expect(abort).toHaveBeenCalledTimes(1);
    expect(proc.kill).not.toHaveBeenCalled();
  });

  it('the default abort is engine-prepare.js :: abortPreparation', async () => {
    const ep = require('../src/utils/engine-prepare');
    const spy = jest.spyOn(ep, 'abortPreparation').mockImplementation(() => {});
    const proc = fakeProc();
    proc.on('SIGTERM', () => {}); // another listener: no re-raise
    await cli.prepareBeforeEngineStart({ proc, prepare: async () => { proc.emit('SIGTERM'); return { state: 'failed' }; } });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a platform without one of the signals: the others still listen', async () => {
    const proc = fakeProc();
    const on = proc.on.bind(proc);
    proc.on = (e, fn) => { if (e === 'SIGHUP') { throw new Error('ERR_UNKNOWN_SIGNAL'); } return on(e, fn); };
    let during;
    await cli.prepareBeforeEngineStart({ proc, abort: jest.fn(), prepare: async () => { during = counts(proc); return { state: 'ready' }; } });
    expect(during).toEqual([1, 1, 0, 1]);
    expect(counts(proc)).toEqual([0, 0, 0, 0]);
  });
});
