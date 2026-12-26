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

  test('a dead fan-out process: the legs it left running say why they crashed', async () => {
    plant('w2', { type: 'wave', status: 'running', pid: 999999991, legs: ['w2-1', 'w2-2'] });
    plant('w2-1', { status: 'running', model: 'm/a' });
    plant('w2-2', { status: 'error', model: 'm/b', reason: CREDITS });
    const doc = await status('w2');
    expect(doc.reason).toBe('Fan-out process exited unexpectedly');
    expect(doc.legs.map((l) => [l.status, l.reason])).toEqual([['crashed', 'Parent fan-out process killed'], ['error', CREDITS]]);
  });
});
