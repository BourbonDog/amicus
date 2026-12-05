'use strict';
/**
 * `amicus abort <wave>` (human and --json) and MCP `amicus_abort` on a wave: a leg whose own record
 * (metadata.json) is refused by the session reader (a link, a hard link), cannot be read, or is not a JSON
 * object is not aborted, and it is no longer passed over in silence: it is counted with the legs the session
 * door refused and named the same way (`Skipped leg <id>: <why>` on stderr; a `refused` line from MCP), the
 * reason class only, never the file's contents, within the same listing cap (256 names, then one line with
 * the rest counted). A leg with no record, or one that is not running, is left alone and not named, as
 * before. A REAL temp project; the one link is simulated (helpers/simulated-link.js) so the rows run on
 * every machine; records carry `pid: null`, so nothing is signalled.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { capture } = require('./helpers/hostile-tree');
const { simulateFileLink } = require('./helpers/simulated-link');

let root; let project; let sessions; let decoy;
beforeEach(() => {
  root = tempRoot('abort-unread-leg-');
  project = path.join(root, 'p');
  sessions = path.join(project, '.claude', 'amicus_sessions');
  decoy = path.join(root, 'decoy', 'metadata.json');
  fs.mkdirSync(project);
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

const NOW = '2026-12-05T00:00:00.000Z';
const write = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
const rec = (id, status = 'running') => JSON.stringify({ taskId: id, status, model: 'm', pid: null, createdAt: NOW });
const metaOf = (id) => path.join(sessions, id, 'metadata.json');
const statusOf = (id) => JSON.parse(fs.readFileSync(metaOf(id), 'utf-8')).status;

/** A running wave `wv` with one good running leg `lgood` and the `bad` legs, each written by its builder. */
function plant(bad) {
  write(metaOf('wv'), JSON.stringify({ taskId: 'wv', type: 'wave', status: 'running', pid: null, legs: ['lgood', ...Object.keys(bad)], createdAt: NOW }));
  write(metaOf('lgood'), rec('lgood'));
  for (const [id, build] of Object.entries(bad)) { build(id); }
}
const BAD = {
  lnotjson: (id) => write(metaOf(id), '{"status": "running", '),
  lnull: (id) => write(metaOf(id), 'null'),
  lhard: (id) => { write(path.join(root, 'other', 'm.json'), rec(id)); fs.mkdirSync(path.dirname(metaOf(id)), { recursive: true }); fs.linkSync(path.join(root, 'other', 'm.json'), metaOf(id)); },
  llink: (id) => { write(decoy, rec(id)); write(metaOf(id), rec(id)); simulateFileLink(metaOf(id), decoy); }, // the door refuses it
  llate: (id) => { write(metaOf(id), rec(id)); failRead(id, { code: 'ENOENT', linkRefused: true, reason: 'link' }); }, // after the door looked
};
/** The session reader answers `err` for leg `id`'s record (every other read is the real one). */
function failRead(id, err) {
  const rf = require('../src/utils/run-file-read');
  const real = rf.readSessionFile;
  jest.spyOn(rf, 'readSessionFile').mockImplementation((f, ...a) => {
    if (path.resolve(String(f)) === path.resolve(metaOf(id))) { throw Object.assign(new Error(`${err.code} MARK-NOT-PRINTED`), err); }
    return real.call(rf, f, ...a);
  });
}
const NAMED = {
  lnotjson: 'Skipped leg lnotjson: its record (metadata.json) is not valid JSON, so the leg was not aborted.',
  lnull: 'Skipped leg lnull: its record (metadata.json) is not a JSON object, so the leg was not aborted.',
  lhard: 'Skipped leg lhard: its record (metadata.json) was not read because it shares its contents with another name on disk (a hard link), so the leg was not aborted.',
  llink: /^Skipped leg llink: The project's .+ is a link inside amicus's sessions directory/,
  llate: 'Skipped leg llate: its record (metadata.json) was not read because it is a link, so the leg was not aborted.',
};
const has = (list, want) => (typeof want === 'string' ? list.includes(want) : list.some((l) => want.test(l)));
const cli = (json) => capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wv'], cwd: project, ...(json ? { json: true } : {}) }));
const mcp = async () => JSON.parse((await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'wv' }, project)).content[0].text);
const lines = (s) => s.split('\n').filter(Boolean);

describe.each([['human', false], ['--json', true]])('CLI abort <wave> (%s)', (_label, json) => {
  test('each leg whose record could not be read is named on stderr and not aborted; the good leg is aborted', async () => {
    plant(BAD);
    const r = await cli(json);
    expect(r.ret).toBe(0);
    for (const want of Object.values(NAMED)) { expect([want, has(lines(r.err), want)]).toEqual([want, true]); }
    expect(r.err).not.toContain('MARK-NOT-PRINTED');
    expect(statusOf('lgood')).toBe('aborted');
    for (const id of ['lnotjson', 'lhard', 'llate']) { expect(fs.readFileSync(metaOf(id), 'utf-8')).not.toMatch(/aborted/); }
    expect(JSON.parse(fs.readFileSync(decoy, 'utf-8')).status).toBe('running'); // the link's target is never written
    if (json) { expect(JSON.parse(r.out).aborted).toEqual(['wv', 'lgood']); }
    else { expect(r.out).toContain('Wave wv marked as aborted (1 running leg(s) aborted).'); }
  });

  test('the record is never quoted: only the reason class is printed', async () => {
    plant({ lnotjson: (id) => write(metaOf(id), '{"status": "running", "secret": "MARK-NOT-PRINTED"') });
    const r = await cli(json);
    expect(`${r.out}${r.err}`).not.toContain('MARK-NOT-PRINTED');
  });

  test('control: a leg with no record, and a leg that is not running, are left alone and not named', async () => {
    plant({ lgone: () => {}, ldone: (id) => write(metaOf(id), rec(id, 'complete')) });
    const r = await cli(json);
    expect(r.err).not.toMatch(/Skipped leg/);
    expect(statusOf('lgood')).toBe('aborted');
    expect(statusOf('ldone')).toBe('complete');
  });
});

test('CLI: a record that could not be read for another reason names the error code, never the message', async () => {
  plant({ lio: (id) => { write(metaOf(id), rec(id)); failRead(id, { code: 'EIO' }); } });
  const r = await cli(false);
  expect(lines(r.err)).toContain('Skipped leg lio: its record (metadata.json) could not be read (EIO), so the leg was not aborted.');
  expect(r.err).not.toContain('MARK-NOT-PRINTED');
});

test('CLI: a record that kept changing while it was read is named as such', async () => {
  plant({ lmoving: (id) => { write(metaOf(id), rec(id)); failRead(id, { code: 'EAGAIN', inconsistent: true }); } });
  const r = await cli(false);
  expect(lines(r.err)).toContain('Skipped leg lmoving: its record (metadata.json) kept changing while it was read, so the leg was not aborted.');
});

test('CLI: such legs share the listing cap with door refusals: 256 named, then one line with the rest counted', async () => {
  const bad = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`lbad${i}`, (id) => write(metaOf(id), 'x')]));
  plant(bad);
  const wave = JSON.parse(fs.readFileSync(metaOf('wv'), 'utf-8'));
  wave.legs = wave.legs.concat(Array.from({ length: 150 }, (_, i) => `door/${i}`)); // 150 the door refuses
  fs.writeFileSync(metaOf('wv'), JSON.stringify(wave));
  const r = await cli(false);
  expect(lines(r.err).filter((l) => l.startsWith('Skipped leg '))).toHaveLength(256);
  expect(lines(r.err)).toContain('... and 44 more legs skipped.');
  expect(statusOf('lgood')).toBe('aborted');
});

describe('MCP amicus_abort <wave>', () => {
  test('each leg whose record could not be read is a `refused` line; the good leg is aborted', async () => {
    plant(BAD);
    const doc = await mcp();
    expect(doc.legsAborted).toBe(1);
    expect(statusOf('lgood')).toBe('aborted');
    expect(doc.refused).toHaveLength(Object.keys(NAMED).length);
    for (const want of Object.values(NAMED)) {
      const mine = typeof want === 'string' ? want.replace(/^Skipped leg /, '') : new RegExp(want.source.replace('^Skipped leg ', '^'));
      expect([mine, has(doc.refused, mine)]).toEqual([mine, true]);
    }
    expect(doc.refused.join('\n')).not.toContain('MARK-NOT-PRINTED');
    expect(JSON.parse(fs.readFileSync(decoy, 'utf-8')).status).toBe('running');
  });

  test('control: a leg with no record, and one that is not running, give no `refused` key', async () => {
    plant({ lgone: () => {}, ldone: (id) => write(metaOf(id), rec(id, 'complete')) });
    const doc = await mcp();
    expect(doc).not.toHaveProperty('refused');
    expect(doc.legsAborted).toBe(1);
  });
});
