// tests/mcp-fanout.test.js
'use strict';

const { getTools } = require('../src/mcp-tools');

describe('amicus_fanout MCP surface (F4)', () => {
  it('defines the amicus_fanout tool with models array and prompt', () => {
    const tool = getTools().find(t => t.name === 'amicus_fanout');
    expect(tool).toBeDefined();
    expect(tool.description).toMatch(/parallel/i);
    expect(tool.inputSchema.models).toBeDefined();
    expect(tool.inputSchema.prompt).toBeDefined();
  });

  it('handler writes briefing.md and spawns the CLI with --prompt-file, never inline prompt', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../src/mcp-server.js'), 'utf-8');
    expect(src).toContain('async amicus_fanout(');
    expect(src).toContain("'--prompt-file'");
    expect(src).toContain("'--wave-id'");
    expect(src).toContain('briefing.md');
    // wave-aware status + read
    expect(src).toMatch(/type === 'wave'/);
  });

  it('forwards --cowork-process and --session-id to the spawned fanout legs (#10)', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../src/mcp-server.js'), 'utf-8');
    // Scope to the amicus_fanout handler body
    const start = src.indexOf('async amicus_fanout(');
    const end = src.indexOf('async amicus_council_tally(', start);
    const handler = src.slice(start, end);
    expect(handler).toContain("'--cowork-process'");
    expect(handler).toContain('input.coworkProcess');
    expect(handler).toContain("'--session-id'");
    expect(handler).toContain('input.parentSession');
  });

  // v4.7 F8 (D13, errata E-PR3-2): argv-only forward — unlike pack, this does
  // NOT pre-seed the wave metadata (no single-resolution rule forces it here);
  // the spawned CLI child's own cli-handlers-fanout.js stores the tag on wave
  // metadata itself (Task 3), so fanout.js's metaTag inherit arm has no MCP
  // producer and is defense-in-depth only.
  it('forwards --tag to the spawned fanout legs when provided, argv-only (not pre-seeded on wave metadata) (F8 D13)', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../src/mcp-server.js'), 'utf-8');
    const start = src.indexOf('async amicus_fanout(');
    const end = src.indexOf('async amicus_council_tally(', start);
    const handler = src.slice(start, end);
    expect(handler).toContain("'--tag'");
    expect(handler).toContain('input.tag');
    // The push must live in the args-builder section (after `const args = [`),
    // not inside the pre-spawn metadata.json write above it — confirms this is
    // an argv-only forward, never a wave-metadata pre-seed.
    const argsIdx = handler.indexOf('const args = [');
    const tagPushIdx = handler.indexOf("args.push('--tag'");
    expect(argsIdx).toBeGreaterThan(-1);
    expect(tagPushIdx).toBeGreaterThan(argsIdx);
  });
});

describe('wave crash detection in amicus_status', () => {
  it('source: wave branch probes the fanout pid and cascades crashed to running legs', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '../src/mcp-server.js'), 'utf-8');
    const waveBranch = src.slice(src.indexOf("metadata.type === 'wave'"), src.indexOf('async amicus_read('));
    expect(waveBranch).toContain('process.kill(metadata.pid, 0)');
    expect(waveBranch).toContain('Fan-out process exited unexpectedly');
    expect(waveBranch).toContain('Parent fan-out process killed');
    expect(src).toContain('never leave a pid-less wave record');
  });

  it('behavioral: wave with dead pid is marked crashed and running legs cascade', async () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    const { handlers } = require('../src/mcp-server');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-crash-'));
    try {
      // Create wave session dir
      const waveId = 'wave-crash-test-001';
      const legId  = 'wave-crash-leg-001';
      const sessBase = path.join(tmpDir, '.claude', 'amicus_sessions');

      const waveDir = path.join(sessBase, waveId);
      fs.mkdirSync(waveDir, { recursive: true });
      fs.writeFileSync(path.join(waveDir, 'metadata.json'), JSON.stringify({
        taskId: waveId, type: 'wave', status: 'running',
        pid: 999999991, legs: [legId],
        headless: true, createdAt: new Date().toISOString(),
      }, null, 2));

      // Create a running leg
      const legDir = path.join(sessBase, legId);
      fs.mkdirSync(legDir, { recursive: true });
      fs.writeFileSync(path.join(legDir, 'metadata.json'), JSON.stringify({
        taskId: legId, status: 'running',
        createdAt: new Date().toISOString(),
      }, null, 2));

      // Call status — pid 999999991 is guaranteed dead
      const result = await handlers.amicus_status({ taskId: waveId }, tmpDir);
      const response = JSON.parse(result.content[0].text);

      // Wave itself must be crashed
      expect(response.status).toBe('crashed');
      expect(response.reason).toBeDefined();

      // The wave metadata file on disk must be updated
      const waveMeta = JSON.parse(fs.readFileSync(path.join(waveDir, 'metadata.json'), 'utf-8'));
      expect(waveMeta.status).toBe('crashed');
      expect(waveMeta.crashedAt).toBeDefined();

      // The running leg must have been cascaded to crashed
      const legMeta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
      expect(legMeta.status).toBe('crashed');
      expect(legMeta.reason).toBe('Parent fan-out process killed');

      // The legs array in the response must reflect the cascade
      const crashedLeg = response.legs.find(l => l.taskId === legId);
      expect(crashedLeg).toBeDefined();
      expect(crashedLeg.status).toBe('crashed');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('behavioral: EPERM from kill(pid, 0) means alive — wave and running legs are not cascaded to crashed', async () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    const { handlers } = require('../src/mcp-server');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-eperm-'));
    const killSpy = jest.spyOn(process, 'kill').mockImplementation(() => {
      const e = new Error('kill EPERM'); e.code = 'EPERM'; throw e;
    });
    try {
      const waveId = 'wave-eperm-test-001';
      const legId  = 'wave-eperm-leg-001';
      const sessBase = path.join(tmpDir, '.claude', 'amicus_sessions');

      const waveDir = path.join(sessBase, waveId);
      fs.mkdirSync(waveDir, { recursive: true });
      fs.writeFileSync(path.join(waveDir, 'metadata.json'), JSON.stringify({
        taskId: waveId, type: 'wave', status: 'running',
        pid: process.pid, legs: [legId],
        headless: true, createdAt: new Date().toISOString(),
      }, null, 2));

      const legDir = path.join(sessBase, legId);
      fs.mkdirSync(legDir, { recursive: true });
      fs.writeFileSync(path.join(legDir, 'metadata.json'), JSON.stringify({
        taskId: legId, status: 'running',
        createdAt: new Date().toISOString(),
      }, null, 2));

      const result = await handlers.amicus_status({ taskId: waveId }, tmpDir);
      const response = JSON.parse(result.content[0].text);

      // Wave must stay running — EPERM is not a crash signal
      expect(response.status).toBe('running');

      const waveMeta = JSON.parse(fs.readFileSync(path.join(waveDir, 'metadata.json'), 'utf-8'));
      expect(waveMeta.status).toBe('running');
      expect(waveMeta.crashedAt).toBeUndefined();

      // The running leg must NOT have been cascaded to crashed
      const legMeta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
      expect(legMeta.status).toBe('running');
    } finally {
      killSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('amicus_read on crashed wave without wave.json', () => {
  it('amicus_read on a crashed wave without wave.json is honest about it', async () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    const { handlers } = require('../src/mcp-server');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-read-crash-'));
    try {
      const waveId = 'wave-read-crash-001';
      const sessBase = path.join(tmpDir, '.claude', 'amicus_sessions');
      const waveDir = path.join(sessBase, waveId);
      fs.mkdirSync(waveDir, { recursive: true });

      // Write wave metadata with 'crashed' status — no wave.json present
      fs.writeFileSync(path.join(waveDir, 'metadata.json'), JSON.stringify({
        taskId: waveId, type: 'wave', status: 'crashed', legs: ['x-1'],
        headless: true, createdAt: new Date().toISOString(),
      }, null, 2));

      const result = await handlers.amicus_read({ taskId: waveId, mode: 'summary' }, tmpDir);

      // Must be a non-error response with an honest message about the crash
      expect(result.isError).toBeUndefined();
      expect(/ended with status 'crashed'/.test(result.content[0].text)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('a wave of another project, found through the session index: its legs\' progress is read there', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { handlers } = require('../src/mcp-server');
  const sessionPath = require('../src/utils/session-path');
  const OLD = new Date(Date.now() - 60 * 60 * 1000);
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-owner-')); fs.mkdirSync(path.join(tmp, 'a')); });
  afterEach(() => { jest.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

  /** A session of `project`, recorded in the index; with `said`, one assistant message an hour old and its usage. */
  function plant(project, id, meta, said) {
    const dir = path.join(tmp, project, '.claude', 'amicus_sessions', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: id, status: 'running', pid: null, model: 'm/x', createdAt: OLD.toISOString(), ...meta }));
    if (said) {
      const conversation = path.join(dir, 'conversation.jsonl');
      fs.writeFileSync(conversation, `${JSON.stringify({ role: 'assistant', content: said, timestamp: OLD.toISOString() })}\n`);
      fs.utimesSync(conversation, OLD, OLD);
      fs.writeFileSync(path.join(dir, 'progress.json'), JSON.stringify({ stage: 'receiving', updatedAt: OLD.toISOString(),
        usage: { tokens: { input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, costReported: 0.25 } }));
    }
    require('../src/utils/session-index').recordSession(id, path.join(tmp, project));
  }
  const status = async (id, project) => JSON.parse((await handlers.amicus_status({ taskId: id }, path.join(tmp, project))).content[0].text);

  // Named mutant PROGRESSUNDERCALLER: getSessionDir(cwd, legId).
  it('messages, activity, usage and the stall flag are the same from either project', async () => {
    plant('b', 'own1', { type: 'wave', legs: ['own1-1'] });
    plant('b', 'own1-1', {}, 'half way there');
    const [there] = (await status('own1', 'b')).legs;
    expect(there).toMatchObject({ status: 'running', messages: 1, stalled: true, usage: { cost: { amount: 0.25 } } });
    expect(there.latestActivity).toContain('half way there');
    expect((await status('own1', 'a')).legs).toEqual([there]);
  });

  // Named mutant OWNERPERLEG: the project of each leg, not of the wave.
  it('a wave of the caller\'s own project reads only that project, whatever the index says of a leg', async () => {
    plant('a', 'own2', { type: 'wave', legs: ['own2-1', 'theirs'] });
    plant('a', 'own2-1', {}, 'mine');
    plant('b', 'theirs', { model: 'm/b' }, 'not mine');
    const { legs } = await status('own2', 'a');
    expect(legs.map((l) => l.messages)).toEqual([1, 0]);
    expect(legs[1]).toMatchObject({ status: 'unknown', model: null });
    expect(JSON.stringify(legs)).not.toContain('not mine');
  });

  // Named mutant LEGRECORDBYINDEX: readMetadata(legId, owner), which follows the index when the owner has no such leg.
  it('a leg with no session folder in the wave\'s project is described by wave.json, not by another project\'s session of its id', async () => {
    plant('a', 'own6', { type: 'wave', status: 'error', legs: ['own6-1'] });
    fs.writeFileSync(path.join(tmp, 'a', '.claude', 'amicus_sessions', 'own6', 'wave.json'),
      JSON.stringify({ legs: [{ taskId: 'own6-1', modelInput: 'm/a', status: 'error', error: 'no route for m/a' }] }));
    plant('b', 'own6-1', { status: 'error', model: 'm/b', reason: 'the other project\'s reason' });
    const wave = await status('own6', 'a');
    expect(wave.legs).toEqual([expect.objectContaining({ status: 'error', model: 'm/a', reason: 'no route for m/a' })]);
    expect(wave.reason).toBe('1 leg failed: no route for m/a');
  });

  // Named mutant INDEXWINS: the owner read from the session index, not from where the wave was found.
  it('a copied project folder (the same wave and leg ids in both): the caller\'s own copy answers whole', async () => {
    for (const [project, status, said] of [['a', 'running', 'in a'], ['b', 'complete', 'in b']]) { // b is recorded last
      plant(project, 'own4', { type: 'wave', legs: ['own4-1'] });
      plant(project, 'own4-1', { status }, said);
    }
    for (const [project, leg] of [['a', { status: 'running', latestPreview: 'in a' }], ['b', { status: 'complete', latestPreview: 'in b' }]]) {
      expect((await status('own4', project)).legs).toEqual([expect.objectContaining(leg)]);
    }
  });

  // The one way to mix them: the wave is only in the other project, a leg of the same id is in both.
  // Named mutant LEGSTATUSUNDERCALLER: readMetadata(legId, cwd).
  it('a leg id the caller\'s project also holds: status and progress both come from the wave\'s project', async () => {
    plant('a', 'own5-1', { status: 'complete', model: 'm/a' }, 'in a');
    plant('b', 'own5', { type: 'wave', legs: ['own5-1'] });
    plant('b', 'own5-1', { model: 'm/b' }, 'in b');
    expect((await status('own5', 'a')).legs).toEqual([expect.objectContaining({ status: 'running', model: 'm/b', latestPreview: 'in b', stalled: true })]);
  });

  // Named mutant OWNERTWICE: a second sessionOwnerAndDir call in the cascade.
  it('the owner is resolved once, a crash included', async () => {
    plant('b', 'own3', { type: 'wave', pid: 999999991, legs: ['own3-1', 'own3-2'] });
    plant('b', 'own3-1', {}, 'one');
    plant('b', 'own3-2', {}, 'two');
    const resolve = jest.spyOn(sessionPath, 'sessionOwnerAndDir');
    const doc = await status('own3', 'a');
    expect(doc.legs.map((l) => [l.status, l.messages])).toEqual([['crashed', 1], ['crashed', 1]]);
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
