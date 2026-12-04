// tests/fanout-council-dropped.test.js
'use strict';

/**
 * `amicus fanout --council <name>`: a preset member that does not resolve is
 * announced WITH its reason. Human mode: a stderr line. --json: data on the
 * wave document's `notices` (passed to runFanout as `councilNotices`), never a
 * stderr line. A saved council `trio = [gemini, gpt, deepseek]` over a catalog
 * without `deepseek` keeps this test independent of the gatewayOnly pin.
 * Before: stderr `Notice: dropped unavailable council member(s): deepseek` (no
 * reason) in human mode; nothing under --json.
 *
 * Named mutants (cli-handlers-fanout.js, after the final lines exist):
 *  CLIJSON — `if (useJson) { councilNotices = dropLines; } else {` becomes
 *            `if (false) { councilNotices = dropLines; } else {`: RED the json test.
 *  CLIHUMAN — `process.stderr.write(\`Notice: ${l}\\n\`)` loses the reason by
 *            writing `Notice: ${l.split(' — ')[0]}\\n`: RED the human test.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins } = require('./helpers/frozen-pins');

const REASON = 'resolved id is not present in the cached model catalog';
let tmp; let errSpy;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-drop-'));
  process.env.AMICUS_CONFIG_DIR = tmp;
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ councils: { trio: ['gemini', 'gpt', 'deepseek'] } }));
  errSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  errSpy.mockRestore();
  delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true });
  jest.dontMock(path.resolve(__dirname, '../src/utils/curated-pins'));
  jest.dontMock(path.resolve(__dirname, '../src/utils/model-catalog'));
  jest.dontMock(path.resolve(__dirname, '../src/sidecar/fanout'));
  jest.resetModules();
});

function load({ withDeepseek }) {
  jest.resetModules();
  useFrozenPins(jest);
  const al = require('../src/utils/config').getEffectiveAliases();
  const ids = [al.gemini, al.gpt].concat(withDeepseek ? [al.deepseek] : []);
  jest.doMock(path.resolve(__dirname, '../src/utils/model-catalog'), () => ({
    ...jest.requireActual(path.resolve(__dirname, '../src/utils/model-catalog')),
    readCache: () => ({ models: ids.map((id) => ({ id })) }),
  }));
  const runFanout = jest.fn(async () => ({ exitCode: 0 }));
  jest.doMock(path.resolve(__dirname, '../src/sidecar/fanout'), () => ({
    ...jest.requireActual(path.resolve(__dirname, '../src/sidecar/fanout')), runFanout,
  }));
  return { handleFanout: require('../src/cli-handlers-fanout').handleFanout, runFanout };
}

const stderrText = () => errSpy.mock.calls.map((c) => String(c[0])).join('');

describe('fanout --council: a dropped preset member is announced with its reason', () => {
  test('human mode: a stderr Notice naming the seat and the reason; nothing rides the wave document', async () => {
    const { handleFanout, runFanout } = load({ withDeepseek: false });
    await handleFanout({ prompt: 'p', council: 'trio' });
    expect(stderrText()).toBe(`Notice: seat deepseek was not seated — ${REASON}\n`);
    expect(runFanout.mock.calls[0][0].models).toBe('gemini,gpt');
    expect(runFanout.mock.calls[0][0].councilNotices).toEqual([]);
  });

  test('--json: no stderr line; the same sentence is data for the wave document (councilNotices)', async () => {
    const { handleFanout, runFanout } = load({ withDeepseek: false });
    await handleFanout({ prompt: 'p', council: 'trio', json: true });
    expect(stderrText()).toBe('');
    expect(runFanout.mock.calls[0][0].councilNotices).toEqual([`seat deepseek was not seated — ${REASON}`]);
  });

  test('nothing dropped: no notice, empty councilNotices', async () => {
    const { handleFanout, runFanout } = load({ withDeepseek: true });
    await handleFanout({ prompt: 'p', council: 'trio', json: true });
    expect(stderrText()).toBe('');
    expect(runFanout.mock.calls[0][0].councilNotices).toEqual([]);
    expect(runFanout.mock.calls[0][0].models).toBe('gemini,gpt,deepseek');
  });
});
