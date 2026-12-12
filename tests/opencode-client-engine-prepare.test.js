// tests/opencode-client-engine-prepare.test.js
'use strict';

/**
 * opencode-client.js :: startServer prepares the engine first, visibly, through
 * utils/engine-prepare-cli.js :: prepareBeforeEngineStart (seam: options._prepareEngine).
 */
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
