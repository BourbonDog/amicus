'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { appendEvent, createEventTail, EVENTS_FILE, EVENTS_SCHEMA_VERSION } = require('../../src/observe/events');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'events-')); }

describe('appendEvent envelope', () => {
  test('stamps schemaVersion/type/ts and preserves payload', () => {
    const dir = tmp();
    appendEvent(dir, { event: 'leg-started', id: 'w1', legId: 'w1-1', model: 'gpt', modelInput: 'gpt' });
    const lines = fs.readFileSync(path.join(dir, EVENTS_FILE), 'utf-8').trim().split('\n');
    const doc = JSON.parse(lines[0]);
    expect(doc).toMatchObject({ schemaVersion: EVENTS_SCHEMA_VERSION, type: 'event', event: 'leg-started', id: 'w1', legId: 'w1-1', model: 'gpt' });
    expect(typeof doc.ts).toBe('string');
  });

  test('never throws on an unwritable dir', () => {
    expect(() => appendEvent(path.join(os.tmpdir(), 'no', 'such', 'dir-nope'), { event: 'x', id: 'y' })).not.toThrow();
  });
});

describe('createEventTail poll protocol', () => {
  test('reads only newline-terminated lines; holds a torn tail until completed', () => {
    const dir = tmp();
    const file = path.join(dir, EVENTS_FILE);
    const tail = createEventTail(file);
    expect(tail.poll()).toEqual([]);                 // file absent -> missed tick

    appendEvent(dir, { event: 'wave-started', id: 'w1', models: ['gpt'], legIds: ['w1-1'] });
    const first = tail.poll();
    expect(first).toHaveLength(1);
    expect(first[0].event).toBe('wave-started');

    // simulate a torn write: bytes with no trailing newline
    fs.appendFileSync(file, '{"schemaVersion":1,"type":"event","event":"leg-star');
    expect(tail.poll()).toEqual([]);                 // held (no newline yet)

    fs.appendFileSync(file, 'ted","id":"w1","legId":"w1-1"}\n');
    const done = tail.poll();
    expect(done).toHaveLength(1);
    expect(done[0].event).toBe('leg-started');
  });

  test('skips a corrupt line and continues', () => {
    const dir = tmp();
    const file = path.join(dir, EVENTS_FILE);
    fs.writeFileSync(file, 'not json\n' + JSON.stringify({ schemaVersion: 1, type: 'event', event: 'run-terminal', id: 'c1', status: 'complete' }) + '\n');
    const tail = createEventTail(file);
    const out = tail.poll();
    expect(out).toHaveLength(1);
    expect(out[0].event).toBe('run-terminal');
  });

  test('returns multiple complete lines appended before a single poll, in order', () => {
    const dir = tmp();
    const file = path.join(dir, EVENTS_FILE);
    const tail = createEventTail(file);

    // Three legs start/finish between poll ticks — no poll() between appends.
    appendEvent(dir, { event: 'leg-started', id: 'w1', legId: 'w1-1' });
    appendEvent(dir, { event: 'leg-started', id: 'w1', legId: 'w1-2' });
    appendEvent(dir, { event: 'leg-finished', id: 'w1', legId: 'w1-1' });

    const out = tail.poll();
    expect(out.map((e) => e.event)).toEqual(['leg-started', 'leg-started', 'leg-finished']);
    expect(out.map((e) => e.legId)).toEqual(['w1-1', 'w1-2', 'w1-1']);

    // Carry must be empty — no phantom trailing event on the next poll.
    expect(tail.poll()).toEqual([]);
  });

  test('skips a corrupt line sandwiched between two valid lines, in one poll', () => {
    const dir = tmp();
    const file = path.join(dir, EVENTS_FILE);
    fs.writeFileSync(
      file,
      JSON.stringify({ schemaVersion: 1, type: 'event', event: 'leg-started', id: 'w1', legId: 'w1-1' }) + '\n' +
      'not json\n' +
      JSON.stringify({ schemaVersion: 1, type: 'event', event: 'leg-finished', id: 'w1', legId: 'w1-1' }) + '\n',
    );
    const tail = createEventTail(file);
    const out = tail.poll();
    expect(out.map((e) => e.event)).toEqual(['leg-started', 'leg-finished']);
  });

  test('no growth since last poll returns []', () => {
    const dir = tmp();
    appendEvent(dir, { event: 'wave-terminal', id: 'w1', status: 'complete', exitCode: 0 });
    const tail = createEventTail(path.join(dir, EVENTS_FILE));
    expect(tail.poll()).toHaveLength(1);
    expect(tail.poll()).toEqual([]);
  });
});

// Polish round (N5): a refused events.jsonl write (here a link at the file: utils/run-file-write.js) left only a
// debug line, so `watch` showed a run that looked stalled. It is now said once per run dir at warn level.
describe('a refused events.jsonl write is surfaced once per run dir', () => {
  const { logger } = require('../../src/utils/logger');
  const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
  test('two refused appends in one dir warn once; another dir warns again; nothing is written through the link', () => {
    const root = require('../helpers/temp-root').tempRoot('events-warn-');
    const decoy = path.join(root, 'decoy');
    fs.mkdirSync(decoy);
    const dirs = ['run-a', 'run-b'].map((d) => path.join(root, d));
    for (const d of dirs) { fs.mkdirSync(d); fs.symlinkSync(decoy, path.join(d, EVENTS_FILE), DIR_LINK); }
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      appendEvent(dirs[0], { event: 'x', id: 'r1' });
      appendEvent(dirs[0], { event: 'y', id: 'r1' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/events\.jsonl/);
      appendEvent(dirs[1], { event: 'x', id: 'r2' });
      expect(warn).toHaveBeenCalledTimes(2);
      expect(fs.readdirSync(decoy)).toEqual([]);
    } finally {
      warn.mockRestore();
      for (const d of dirs) { fs.unlinkSync(path.join(d, EVENTS_FILE)); } // the links first, never a recursive delete through one
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
