'use strict';
/**
 * template/store.js :: resolveTemplate is the one place a template value becomes a file read. A value
 * reaches it from `--template`, from a pack (a pack file can be named by path, and a pack saved from a
 * run), and from MCP through a pack. A value whose TEXT names a network or device location
 * (utils/path-fence.js :: isRemoteRootText: `\\host\share\…`, `//host/share/…`, `\\?\…`, `\\.\…`, and
 * on macOS `/net/…`) is refused before any filesystem call, with a fixed message, whoever supplied it.
 * Built-in names, names in the user's template store, and relative or absolute LOCAL paths keep working.
 * Planted paths use TEST-NET-1 only; the fs spy refuses (never forwards) any call on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { resolveTemplate } = require('../../src/template/store');

const REFUSED = 'Error: a template path that names a network or device location is refused; use a local file or a template name.';

let cfg;
beforeEach(() => {
  cfg = tempRoot('tpl-gate-');
  process.env.AMICUS_CONFIG_DIR = cfg;
});
afterEach(() => {
  delete process.env.AMICUS_CONFIG_DIR;
  fs.rmSync(cfg, { recursive: true, force: true });
});

describe('a network or device template path is refused before any filesystem call', () => {
  test.each([
    ['a UNC path', '\\\\192.0.2.8\\share\\t.md'],
    ['a forward-slash UNC path', '//192.0.2.8/share/t.md'],
    ['a device-namespace UNC path', '\\\\?\\UNC\\192.0.2.8\\share\\t.md'],
    ['a device-namespace drive path', '\\\\?\\C:\\192.0.2.8\\t.md'],
    ['a device path', '\\\\.\\192.0.2.8\\t.md'],
  ])('%s', (_label, value) => {
    const spy = installFsTouchSpy(['192.0.2.8']);
    let res;
    try { res = resolveTemplate(value); } finally { spy.uninstall(); }
    expect(res).toEqual({ error: REFUSED });
    expect(spy.touches).toEqual([]);
  });

  test('a pack file whose briefing.template is a network path: validation never reads it', () => {
    const { validatePack } = require('../../src/pack/pack-validate');
    fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ aliases: { a: 'v/a', b: 'v/b' } }));
    const spy = installFsTouchSpy(['192.0.2.8']);
    let v;
    try {
      v = validatePack({ schemaVersion: 1, type: 'pack', name: 'p', version: '1.0.0', kind: 'fanout',
        bench: ['a', 'b'], briefing: { template: '\\\\192.0.2.8\\share\\t.md' } }, { mode: 'run' });
    } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(v.ok).toBe(false);
  });
});

describe('every legitimate template form keeps working', () => {
  test('a built-in name', () => {
    expect(resolveTemplate('review')).toMatchObject({ name: 'review', builtin: true });
  });

  test('a name in the user template store', () => {
    fs.mkdirSync(path.join(cfg, 'templates'));
    fs.writeFileSync(path.join(cfg, 'templates', 'mini.md'), 'Hello {{prompt}}');
    expect(resolveTemplate('mini')).toMatchObject({ name: 'mini', text: 'Hello {{prompt}}', builtin: false });
  });

  test('an absolute local .md path, and an absolute local path with no .md suffix', () => {
    const a = path.join(cfg, 'abs.md');
    const b = path.join(cfg, 'plain-template');
    fs.writeFileSync(a, 'A');
    fs.writeFileSync(b, 'B');
    expect(resolveTemplate(a)).toMatchObject({ name: 'abs', path: a, text: 'A' });
    expect(resolveTemplate(b)).toMatchObject({ path: b, text: 'B' });
  });

  test('a relative local path (resolved from the current directory)', () => {
    const rel = path.relative(process.cwd(), path.join(cfg, 'rel.md'));
    fs.writeFileSync(path.join(cfg, 'rel.md'), 'R');
    expect(resolveTemplate(rel)).toMatchObject({ name: 'rel', text: 'R' });
  });
});
