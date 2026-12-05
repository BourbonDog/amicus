'use strict';
/**
 * A pack FILE (named by path on the command line, or by an MCP `pack` argument) can come from a
 * repository, so its `briefing.template` is a value someone else may have written. When it does not
 * resolve, pack validation says so with a FIXED message that repeats no byte of the value (it can be
 * a path, and it can carry terminal escapes). Validation never resolves a network or device template
 * path at all (template/store.js :: resolveTemplate refuses it by its text).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { validatePack } = require('../../src/pack/pack-validate');

let cfg;
beforeEach(() => {
  cfg = tempRoot('pack-tpl-warn-');
  process.env.AMICUS_CONFIG_DIR = cfg;
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ aliases: { a: 'v/a', b: 'v/b' } }));
});
afterEach(() => { delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(cfg, { recursive: true, force: true }); });

const pack = (template) => ({ schemaVersion: 1, type: 'pack', name: 'p', version: '1.0.0', kind: 'fanout', bench: ['a', 'b'], briefing: { template } });
const VALUES = [
  ['a missing local path', path.join(cfg || os.tmpdir(), 'nope', 'secret-name.md')],
  ['a name with terminal escapes', 'evil\u001b]8;;https://192.0.2.1/\u0007x\u001b[2J'],
  ['a network path', '\\\\192.0.2.1\\share\\t.md'],
];

test.each(VALUES)('save mode: %s gives the fixed warning, with no byte of the value', (_label, value) => {
  const res = validatePack(pack(value), { mode: 'save' });
  expect(res.ok).toBe(true);
  expect(res.warnings).toEqual(['briefing.template does not resolve on this machine (packs travel; it may exist where the pack is used)']);
});

test.each(VALUES)('run mode: %s gives the fixed error, with no byte of the value', (_label, value) => {
  const res = validatePack(pack(value), { mode: 'run' });
  expect(res.ok).toBe(false);
  expect(res.errors).toEqual(['briefing.template does not resolve']);
});
