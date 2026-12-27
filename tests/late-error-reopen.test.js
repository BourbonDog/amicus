'use strict';

/**
 * N-01: `continue` and `resume` pass the rider to finalizeSession, like `promoted`.
 * Named mutants: CONTINUELATEDROPPED / RESUMELATEDROPPED — drop `, lateError: result && result.lateError`
 * from continue.js's / resume.js's finalizeSession opts. Measured: each reds its own test here
 * ('a COMPLETED continue …' / 'a COMPLETED resume …'). STARTLATEDROPPED (start.js, same edit) reds the
 * e2e solo 'human: …', '--json: …' and '--json start: no file, stream or ledger row carries the key'.
 */

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../src/headless', () => ({ runHeadless: jest.fn() }));
jest.mock('../src/sidecar/interactive', () => ({ runInteractive: jest.fn() }));
jest.mock('../src/sidecar/interactive-process', () => ({ checkElectronAvailable: jest.fn(() => true) }));
jest.mock('../src/utils/mcp-discovery', () => ({ discoverParentMcps: jest.fn(() => null) }));
jest.mock('../src/opencode-client', () => ({ loadMcpConfig: jest.fn(() => null), parseMcpSpec: jest.fn(() => null) }));
jest.mock('../src/utils/model-validator', () => ({ warnIfNotInCatalog: jest.fn() }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { continueSidecar } = require('../src/sidecar/continue');
const { resumeSidecar } = require('../src/sidecar/resume');
const { runHeadless } = require('../src/headless');
const { SessionPaths } = require('../src/sidecar/session-utils');

const LATE = 'Key limit exceeded (monthly limit).';
const usage = { tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, costReported: 0.01 };
let projectDir;
let prevConfig;
beforeEach(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-reopen-'));
  prevConfig = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = path.join(projectDir, 'cfg');
  fs.mkdirSync(process.env.AMICUS_CONFIG_DIR);
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  if (prevConfig === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prevConfig; }
  fs.rmSync(projectDir, { recursive: true, force: true });
});
function seedSession(taskId, overrides = {}) {
  const dir = path.join(projectDir, '.claude', 'amicus_sessions', taskId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    taskId, model: 'google/gemini-2.5-flash', agent: 'build', briefing: 'orig',
    createdAt: new Date().toISOString(), status: 'complete', ...overrides,
  }));
}
const meta = (taskId) => JSON.parse(fs.readFileSync(
  SessionPaths.metadataFile(SessionPaths.sessionDir(projectDir, taskId)), 'utf-8'));

test('a COMPLETED continue stamps lateError on the new session', async () => {
  seedSession('old0n011');
  runHeadless.mockResolvedValue({ summary: 'done', completed: true, timedOut: false, aborted: false, taskId: 'new0n011', lateError: LATE, usage });
  await continueSidecar({ taskId: 'old0n011', newTaskId: 'new0n011', briefing: 'follow-up',
    model: 'google/gemini-2.5-flash', project: projectDir, headless: true, timeout: 5, json: true });
  expect(meta('new0n011').status).toBe('complete');
  expect(meta('new0n011').lateError).toBe(LATE);
});

test('a COMPLETED resume stamps lateError, and a resume without one clears the old one', async () => {
  seedSession('res0n011');
  runHeadless.mockResolvedValue({ summary: 'done', completed: true, timedOut: false, aborted: false, taskId: 'res0n011', lateError: LATE, usage });
  await resumeSidecar({ taskId: 'res0n011', project: projectDir, headless: true, timeout: 5, json: true });
  expect(meta('res0n011').lateError).toBe(LATE);
  runHeadless.mockResolvedValue({ summary: 'done', completed: true, timedOut: false, aborted: false, taskId: 'res0n011', usage });
  await resumeSidecar({ taskId: 'res0n011', project: projectDir, headless: true, timeout: 5, json: true });
  expect('lateError' in meta('res0n011')).toBe(false);
});

// Issue 379: a leg can be resumed as an ordinary session, which records no sources, so its old ones must not stand beside the new answer.
// Named mutant RESUMESTALESOURCES (resume.js: drop ` delete meta.sources;`) reds this test.
test('a resume drops the sources a fan-out leg recorded', async () => {
  seedSession('src0n011', { sources: { searches: { ok: 0, failed: 0 }, pages: [], cited: [] } });
  runHeadless.mockResolvedValue({ summary: 'done', completed: true, timedOut: false, aborted: false, taskId: 'src0n011', usage });
  await resumeSidecar({ taskId: 'src0n011', project: projectDir, headless: true, timeout: 5, json: true });
  expect('sources' in meta('src0n011')).toBe(false);
});

// fix round 1 (review M7): the case only resume's reopen delete guards — a resume that ENDS IN ERROR after
// an earlier late-error completion. Its error branch writes the metadata directly (no finalizeSession), so
// without updateSessionStatus's `delete meta.lateError` the stale rider would sit on an error leg.
// Named mutant RESUMESTALELATE (resume.js: drop ` delete meta.lateError;`) reds this test.
test('a resume that ends in error drops the rider of the earlier completed attempt', async () => {
  seedSession('err0n011', { lateError: LATE });
  runHeadless.mockResolvedValue({ summary: '', completed: false, timedOut: false, aborted: false, taskId: 'err0n011', error: 'boom', usage });
  await resumeSidecar({ taskId: 'err0n011', project: projectDir, headless: true, timeout: 5, json: true });
  expect(meta('err0n011').status).toBe('error');
  expect('lateError' in meta('err0n011')).toBe(false);
});
