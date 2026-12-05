'use strict';
/**
 * `amicus pack save <name> --from-run <id>` copies fields out of a run's own documents (a council
 * run.json, a fanout wave's metadata.json), which are files in the project tree. The briefing template
 * is the one copied field the pack later resolves on disk (template/store.js :: resolveTemplate reads a
 * value that looks like a path), so it is kept only when it is a plain template NAME
 * (pack/pack-run-fields.js :: isBareTemplateName); otherwise it is dropped with a fixed warning that
 * carries no byte of the recorded value. Every other copied string loses its control and bidi
 * characters (council/run-text.js), so the errors and warnings this command prints are clean.
 * Planted paths use TEST-NET-1 only; the fs spy refuses (never forwards) any call on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { parseArgs } = require('../../src/cli');
const { handlePack } = require('../../src/cli-handlers-pack');
const runState = require('../../src/council/run-state');
const { getSessionDir } = require('../../src/session-manager');

// eslint-disable-next-line no-control-regex
const CONTROL_OR_BIDI = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;
const UNC = '\\\\192.0.2.9\\share\\t.md';
const DROPPED = 'Warning: the source run records a briefing template that is not a plain template name; the pack is saved without it.\n';

let cfg; let project; let out; let err;
beforeEach(() => {
  cfg = tempRoot('pack-tpl-cfg-');
  process.env.AMICUS_CONFIG_DIR = cfg;
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({
    aliases: { alpha: 'vendorx/alpha-model', beta: 'vendorx/beta-model', chairmodel: 'vendorx/chair-model' },
  }));
  project = tempRoot('pack-tpl-proj-');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  out.mockRestore();
  err.mockRestore();
  delete process.env.AMICUS_CONFIG_DIR;
  fs.rmSync(cfg, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
});
const stderr = () => err.mock.calls.map((c) => c[0]).join('');
const saved = (name) => JSON.parse(fs.readFileSync(path.join(cfg, 'packs', `${name}.json`), 'utf-8'));
const save = (name, id) => handlePack(parseArgs(['pack', 'save', name, '--from-run', id, '--cwd', project]));

function seedCouncil(id, fields) {
  const runDir = path.join(project, `council-${id}`);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
    schemaVersion: 2, type: 'council-run', runId: id, status: 'complete',
    bench: ['alpha', 'beta'], chair: 'chairmodel', options: {}, ...fields,
  }));
  runState.writePointer(project, id, runDir);
}
function seedWave(id, promptMeta) {
  const dir = getSessionDir(project, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    taskId: id, type: 'wave', status: 'complete', models: ['alpha', 'beta'], legs: [], promptMeta,
  }));
}

describe('a recorded template that is not a plain name is dropped before anything resolves it', () => {
  test('council run.json: a network path is never read, the warning carries none of it, the pack has no briefing', async () => {
    seedCouncil('tp1', { template: { name: UNC } });
    const spy = installFsTouchSpy(['192.0.2.9']);
    let code;
    try { code = await save('tp1pack', 'tp1'); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(code).toBe(0);
    expect(stderr()).toContain(DROPPED);
    expect(stderr()).not.toContain('192.0.2.9');
    expect('briefing' in saved('tp1pack')).toBe(false);
  });

  test('fanout wave metadata.json: the same for promptMeta.template.name', async () => {
    seedWave('wvtp1', { source: 'template', template: { name: UNC } });
    const spy = installFsTouchSpy(['192.0.2.9']);
    let code;
    try { code = await save('wvpack', 'wvtp1'); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(code).toBe(0);
    expect(stderr()).toContain(DROPPED);
    expect(stderr()).not.toContain('192.0.2.9');
    expect('briefing' in saved('wvpack')).toBe(false);
  });

  test.each([
    ['a forward-slash network path', '//192.0.2.9/share/t'],
    ['a macOS automount path', '/net/192.0.2.9/t'],
    ['a parent-directory climb', '..\\..\\192.0.2.9'],
    ['a dots-only name', '..'],
    ['a name ending in .md', '192.0.2.9.md'],
    ['a name with a control character', 'mini\u001b[31m192.0.2.9'],
    ['a name with a bidi control', 'mini\u202e192.0.2.9'],
    ['an over-long name', `a${'b'.repeat(64)}192.0.2.9`],
    ['a non-string', { evil: '192.0.2.9' }],
  ])('%s is dropped with the fixed warning and never resolved', async (_label, name) => {
    seedCouncil('tp2', { template: { name } });
    const spy = installFsTouchSpy(['192.0.2.9']);
    let code;
    try { code = await save('tp2pack', 'tp2'); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(code).toBe(0);
    expect(stderr()).toBe(DROPPED + stderr().slice(DROPPED.length));
    expect(stderr()).not.toContain('192.0.2.9');
    expect('briefing' in saved('tp2pack')).toBe(false);
  });
});

describe('ordinary values are unchanged', () => {
  test.each([['mini'], ['review'], ['my_template-2.v1']])('a plain template name %p is kept, with no drop warning', async (name) => {
    seedCouncil('tp3', { template: { name } });
    expect(await save('tp3pack', 'tp3')).toBe(0);
    expect(saved('tp3pack').briefing).toEqual({ template: name });
    expect(stderr()).not.toContain('not a plain template name');
  });
});

describe('other copied strings print clean', () => {
  test('an unresolvable bench member carrying control and bidi characters is reported without them', async () => {
    seedCouncil('tp4', { bench: ['alpha', 'nope\u001b[2J\u001b[31mx\r\nFAKE\u202e'] });
    const code = await save('tp4pack', 'tp4');
    expect(code).toBe(1);
    const text = stderr();
    expect(text).toContain('unresolvable bench member(s): nope');
    expect(CONTROL_OR_BIDI.test(text.replace(/\n$/, ''))).toBe(false);
  });
});
