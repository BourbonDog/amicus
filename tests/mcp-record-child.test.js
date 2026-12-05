'use strict';
/**
 * The MCP server records each amicus CLI child it starts in the user-level process record
 * (src/utils/process-record.js), by the pid spawn returned, under the project whose sessions directory
 * holds the session. child_process is a recording spy that starts nothing (every other entry point
 * refuses), and process.kill answers "alive" to the probe a record write may run; nothing is signalled.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn(() => ({ pid: 47474, unref: () => {}, on: () => {}, once: () => {} })),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const rec = require('../src/utils/process-record');
const { handlers } = require('../src/mcp-server');

let project; let killSpy;
beforeEach(() => {
  project = tempRoot('mcp-rec-child-');
  fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
  killSpy = jest.spyOn(process, 'kill').mockImplementation((pid, s) => {
    if (s !== 0) { throw new Error('no signal may be sent here'); }
    return true;
  });
});
afterEach(() => { killSpy.mockRestore(); fs.rmSync(project, { recursive: true, force: true }); });

test('amicus_resume: the started child is recorded by its spawned pid, for the project that holds the session', async () => {
  const dir = path.join(project, '.claude', 'amicus_sessions', 'beef6001');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'beef6001', status: 'complete', pid: 51515 }));
  const res = await handlers.amicus_resume({ taskId: 'beef6001' }, project);
  expect(res.isError).toBeFalsy();
  const r = JSON.parse(fs.readFileSync(rec.recordFilePath(project, 'launch', 'beef6001', '47474'), 'utf-8')); // its own launch record
  expect(r).toMatchObject({ pid: 47474, kind: 'launch', id: 'beef6001' });
  expect(killSpy.mock.calls.every((c) => c[1] === 0)).toBe(true);
});

test('a record that cannot be written is said on the tool result: abort cannot stop this run', async () => {
  const dir = path.join(project, '.claude', 'amicus_sessions', 'beef6002');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'beef6002', status: 'complete' }));
  fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
  fs.writeFileSync(rec.recordsDir(), 'x');
  try {
    const res = await handlers.amicus_resume({ taskId: 'beef6002' }, project);
    expect(res.content.map((c) => c.text).join('\n')).toContain(require('../src/utils/abort-signal').SENTENCES.unrecorded);
  } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
});
