'use strict';

/** Issue 373: a failed wave says why, from its legs' reasons when it has none of its own. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { waveReason } = require('../src/mcp-wave-reason');
const { handlers } = require('../src/mcp-server');
const { AGENT_FACING } = require('../src/mcp-agent-text');

const leg = (model, status, reason) => ({ model, status, ...(reason ? { reason } : {}) });

describe('waveReason', () => {
  test('the wave\'s own reason wins, whatever the legs say', () => {
    expect(waveReason({ reason: 'own' }, [leg('a', 'error', 'X')])).toBe('own');
  });

  test('one shared reason, every leg failed', () => {
    expect(waveReason({}, [leg('a', 'error', 'X'), leg('b', 'error', 'X'), leg('c', 'error', 'X')])).toBe('all 3 legs failed: X');
  });

  test('one shared reason, some legs failed', () => {
    expect(waveReason({}, [leg('a', 'error', 'X'), leg('b', 'complete'), leg('c', 'timeout', 'X')])).toBe('2 of 3 legs failed: X');
  });

  test('a reason on a leg that did not fail is not counted', () => {
    expect(waveReason({}, [leg('a', 'error', 'X'), leg('b', 'complete', 'Y'), leg('c', 'running', 'Z')])).toBe('1 of 3 legs failed: X');
  });

  test('different reasons name their models, in order of first appearance', () => {
    expect(waveReason({}, [leg('a', 'error', 'X'), leg('b', 'error', 'Y'), leg('c', 'crashed', 'Y')]))
      .toBe('all 3 legs failed: a: X; b, c: Y');
  });

  test('a failed leg with no reason is never covered by another leg\'s', () => {
    expect(waveReason({}, [leg('a', 'error', 'X'), leg(null, 'error')]))
      .toBe('all 2 legs failed: a: X; unknown model: Unknown error');
  });

  test('one failed leg of one', () => {
    expect(waveReason({}, [leg('a', 'error', 'X')])).toBe('1 leg failed: X');
  });

  test('no reason anywhere, or no legs: Unknown error', () => {
    expect(waveReason({}, [leg('a', 'error'), leg('b', 'error')])).toBe('Unknown error');
    expect(waveReason({}, [])).toBe('Unknown error');
  });

  test('each reason is redacted, then capped at 200 characters', () => {
    const key = `sk-${'or-v1-'}${'0123456789abcdef'.repeat(4)}`;
    // The key straddles character 200, so a cap before the redaction would leave part of it.
    const reason = `${'x'.repeat(180)} ${key} ${'y'.repeat(5000)}`;
    const text = waveReason({}, [leg('a', 'error', reason), leg('b', 'error', reason)]);
    expect(text).not.toContain(key.slice(0, 12));
    expect(text).toContain('<redacted>');
    expect(text.length).toBeLessThanOrEqual('all 2 legs failed: '.length + 200);
  });
});

describe('amicus_status on a failed wave (issue 373)', () => {
  const AUTH = 'Authentication Fails, Your api key: ****0000 is invalid';
  const CREDITS = 'This request would exceed your available credits';
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-wave-reason-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  function plant(id, meta) {
    const dir = path.join(tmp, '.claude', 'amicus_sessions', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: id, createdAt: '2026-12-26T00:00:00.000Z', ...meta }));
  }
  const status = async (id) => JSON.parse((await handlers.amicus_status({ taskId: id }, tmp, undefined, AGENT_FACING)).content[0].text);

  test('each failed leg row carries its reason, and the wave\'s is built from them', async () => {
    plant('w1', { type: 'wave', status: 'error', legs: ['w1-1', 'w1-2', 'w1-3', 'w1-4'] });
    plant('w1-1', { status: 'error', model: 'deepseek/a', reason: AUTH });
    plant('w1-2', { status: 'error', model: 'openrouter/b', reason: CREDITS });
    plant('w1-3', { status: 'error', model: 'openrouter/c', reason: CREDITS });
    plant('w1-4', { status: 'complete', model: 'openrouter/d', reason: 'stale' });
    const doc = await status('w1');
    expect(doc.legs.map((l) => l.reason)).toEqual([AUTH, CREDITS, CREDITS, undefined]);
    expect(doc.reason).toBe(`3 of 4 legs failed: deepseek/a: ${AUTH}; openrouter/b, openrouter/c: ${CREDITS}`);
  });

  // Without AGENT_FACING, as `amicus status --json` and `amicus watch --json` call it: no boundary pass follows.
  // Named mutant LEGROWCAPPED: lateErrorText(record.reason), which also caps and collapses.
  test('a leg row\'s reason is redacted for the command line too, and otherwise whole', async () => {
    const key = `sk-${'or-v1-'}${'0123456789abcdef'.repeat(4)}`;
    const rest = `first line\nsecond  line ${'y'.repeat(2000)}`;
    plant('w8', { type: 'wave', status: 'error', reason: 'own', legs: ['w8-1', 'w8-2'] });
    plant('w8-1', { status: 'error', model: 'm/a', reason: `${key} ${rest}` });
    plant('w8-2', { status: 'error', model: 'm/b', reason: rest });
    const doc = JSON.parse((await handlers.amicus_status({ taskId: 'w8' }, tmp)).content[0].text);
    expect(doc.legs.map((l) => l.reason)).toEqual([`<redacted> ${rest}`, rest]);
  });

  describe('a leg that never routed has no session folder: its row comes from wave.json', () => {
    const { buildRoutingFailureLeg } = require('../src/sidecar/fanout-leg');
    const { buildWaveResult } = require('../src/utils/result-schema');
    const waveFile = (id) => path.join(tmp, '.claude', 'amicus_sessions', id, 'wave.json');
    const oneLine = (text) => text.replace(/\s+/g, ' ');
    /** The document the fan-out itself writes for such a leg. */
    const unrouted = (id, modelInput) => buildRoutingFailureLeg({
      leg: { modelInput, routeResult: { kind: 'error', reason: 'no_key_for_vendor', requested: modelInput } }, legId: id, waveId: 'w', quiet: true });
    const writeWave = (id, legs) => fs.writeFileSync(waveFile(id), JSON.stringify(buildWaveResult({ waveId: id, legs })));
    const row = (doc, i) => { const { model, status: st, reason, phase } = doc.legs[i]; return { model, status: st, reason, phase }; };

    test('no leg routed', async () => {
      plant('w3', { type: 'wave', status: 'error', legs: ['w3-1', 'w3-2'] });
      const legs = [unrouted('w3-1', 'vendorx/a'), unrouted('w3-2', 'vendorx/b')];
      writeWave('w3', legs);
      const doc = await status('w3');
      const [a, b] = legs.map((l) => oneLine(l.error));
      expect(a).toContain('No API key was found for this vendor');
      expect(doc.reason).toBe(`all 2 legs failed: vendorx/a: ${a}; vendorx/b: ${b}`);
      expect(row(doc, 0)).toEqual({ model: 'vendorx/a', status: 'error', reason: a, phase: 'terminal' });
      expect(doc).toMatchObject({ legsComplete: 2, legsTotal: 2 });
    });

    test('two failed with one reason and one never routed: all three are counted', async () => {
      plant('w4', { type: 'wave', status: 'error', legs: ['w4-1', 'w4-2', 'w4-3'] });
      plant('w4-1', { status: 'error', model: 'm/a', reason: CREDITS });
      plant('w4-2', { status: 'error', model: 'm/b', reason: CREDITS });
      const third = unrouted('w4-3', 'vendorx/c');
      writeWave('w4', [{ taskId: 'w4-1', status: 'complete', model: 'not/used' }, third]); // a session record wins over wave.json
      expect((await status('w4')).reason).toBe(`all 3 legs failed: m/a, m/b: ${CREDITS}; vendorx/c: ${oneLine(third.error)}`);
    });

    test.each([
      ['missing', () => {}],
      ['not JSON', (id) => fs.writeFileSync(waveFile(id), '{"legs":[')],
      ['without a list of legs', (id) => fs.writeFileSync(waveFile(id), '{"legs":{}}')],
      // Named mutant UNGUARDEDREAD: fs.readFileSync for wave.json.
      ['a second name of another file (a hard link)', (id) => {
        const target = path.join(tmp, 'elsewhere.json');
        fs.writeFileSync(target, JSON.stringify(buildWaveResult({ waveId: id, legs: [unrouted(`${id}-1`, 'vendorx/a')] })));
        fs.linkSync(target, waveFile(id));
      }],
    ])('wave.json %s: the row stays as it was', async (_name, write) => {
      plant('w5', { type: 'wave', status: 'error', legs: ['w5-1'] });
      write('w5');
      const doc = await status('w5');
      expect(doc.reason).toBe('Unknown error');
      expect(doc.legs[0]).toMatchObject({ model: null, status: 'unknown' });
      expect(doc.legs[0]).not.toHaveProperty('reason');
    });

    test('wave.json that is a link: the session door refuses the whole call', async () => {
      plant('w7', { type: 'wave', status: 'error', legs: ['w7-1'] });
      const target = path.join(tmp, 'elsewhere');
      fs.mkdirSync(target);
      fs.symlinkSync(target, waveFile('w7'), process.platform === 'win32' ? 'junction' : 'dir');
      await expect(status('w7')).rejects.toThrow(/wave\.json is a link inside amicus's sessions directory/);
    });

    // Named mutant RUNNINGREADSDOC: wave.json consulted whatever the wave's status.
    test('a running wave is not answered from wave.json', async () => {
      plant('w6', { type: 'wave', status: 'running', pid: null, legs: ['w6-1'] });
      writeWave('w6', [unrouted('w6-1', 'vendorx/a')]);
      expect((await status('w6')).legs[0]).toMatchObject({ model: null, status: 'unknown' });
    });
  });

  test('a dead fan-out process: the legs it left running say why they crashed', async () => {
    plant('w2', { type: 'wave', status: 'running', pid: 999999991, legs: ['w2-1', 'w2-2'] });
    plant('w2-1', { status: 'running', model: 'm/a' });
    plant('w2-2', { status: 'error', model: 'm/b', reason: CREDITS });
    const doc = await status('w2');
    expect(doc.reason).toBe('Fan-out process exited unexpectedly');
    expect(doc.legs.map((l) => [l.status, l.reason])).toEqual([['crashed', 'Parent fan-out process killed'], ['error', CREDITS]]);
  });
});
