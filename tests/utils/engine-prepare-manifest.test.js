// tests/utils/engine-prepare-manifest.test.js
'use strict';

/**
 * src/utils/engine-prepare-manifest.js :: declarePlugin, on real temp folders: the plugin package is written
 * into the folder's package.json `dependencies` at an exact version, whatever else the file holds.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { declarePlugin, PLUGIN } = require('../../src/utils/engine-prepare-manifest');

const V = '1.18.15';
let tmp;
let file;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-manifest-'));
  file = path.join(tmp, 'package.json');
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const read = () => fs.readFileSync(file, 'utf8');

test('PLUGIN is the engine plugin package', () => {
  expect(PLUGIN).toBe('@opencode-ai/plugin');
});

test('no package.json: writes {"dependencies":{"@opencode-ai/plugin":"1.18.15"}} and a newline', () => {
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  expect(JSON.parse(read())).toEqual({ dependencies: { '@opencode-ai/plugin': V } });
  expect(read().endsWith('\n')).toBe(true);
  expect(fs.readdirSync(tmp)).toEqual(['package.json']);
});

test.each(['devDependencies', 'peerDependencies', 'optionalDependencies'])(
  'the plugin in %s moves to dependencies', (key) => {
    fs.writeFileSync(file, JSON.stringify({ [key]: { '@opencode-ai/plugin': '^1.0.0', other: '2.0.0' } }));
    expect(declarePlugin(tmp, V)).toEqual({ ok: true });
    const out = JSON.parse(read());
    expect(out.dependencies['@opencode-ai/plugin']).toBe(V);
    expect(out[key]).toEqual({ other: '2.0.0' });
  });

test('a range already in dependencies becomes the exact version', () => {
  fs.writeFileSync(file, JSON.stringify({ dependencies: { '@opencode-ai/plugin': '^1.18.0' } }));
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  expect(JSON.parse(read()).dependencies['@opencode-ai/plugin']).toBe(V);
});

test.each(['    ', '\t'])('other keys, their order, indentation %j and the trailing newline are kept', (indent) => {
  const src = { name: 'x', version: '1.0.0', dependencies: { a: '1.0.0' }, scripts: { t: 'echo' } };
  fs.writeFileSync(file, JSON.stringify(src, null, indent) + '\n');
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  const out = JSON.parse(read());
  expect(Object.keys(out)).toEqual(['name', 'version', 'dependencies', 'scripts']);
  expect(out.dependencies).toEqual({ a: '1.0.0', '@opencode-ai/plugin': V });
  expect(read()).toBe(JSON.stringify(out, null, indent) + '\n');
});

test('a BOM and CRLF line endings are read, and CRLF is kept on rewrite', () => {
  fs.writeFileSync(file, '\uFEFF{\r\n  "name": "x"\r\n}\r\n');
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  const text = read();
  expect(text.startsWith('\uFEFF')).toBe(true);
  expect(/(^|[^\r])\n/.test(text)).toBe(false);
  expect(JSON.parse(text.slice(1))).toEqual({ name: 'x', dependencies: { '@opencode-ai/plugin': V } });
  expect(text.endsWith('\r\n')).toBe(true);
});

test('an unchanged file is not rewritten', () => {
  fs.writeFileSync(file, `{"dependencies":{"@opencode-ai/plugin":"${V}"}}`);
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(file, old, old);
  const before = fs.statSync(file).mtimeMs;
  expect(declarePlugin(tmp, V)).toEqual({ ok: true });
  expect(fs.statSync(file).mtimeMs).toBe(before);
});

test.each([
  ['{', 'is not valid JSON'],
  ['[]', 'is not a JSON object'],
  ['{"dependencies":"x"}', 'has a dependencies field that is not an object'],
])('refusal of %j names the file', (content, tail) => {
  fs.writeFileSync(file, content);
  expect(declarePlugin(tmp, V)).toEqual({ ok: false, cause: `the folder's package.json (${file}) ${tail}` });
  expect(read()).toBe(content);
});

test('a failed write names the error code', () => {
  const failing = { ...fs, renameSync: () => { throw Object.assign(new Error('x'), { code: 'EPERM' }); } };
  expect(declarePlugin(tmp, V, { fs: failing })).toEqual({
    ok: false, cause: `the folder's package.json (${file}) could not be written (EPERM)`,
  });
  expect(fs.readdirSync(tmp)).toEqual([]);
});

test('a package.json that cannot be read names the error code and is left alone', () => {
  const content = '{"name":"x"}';
  fs.writeFileSync(file, content);
  const writes = jest.fn();
  const failing = {
    ...fs,
    readFileSync: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); },
    writeFileSync: writes,
  };
  expect(declarePlugin(tmp, V, { fs: failing })).toEqual({
    ok: false, cause: `the folder's package.json (${file}) could not be read (EACCES)`,
  });
  expect(writes).not.toHaveBeenCalled();
  expect(read()).toBe(content);
  expect(fs.readdirSync(tmp)).toEqual(['package.json']);
});
