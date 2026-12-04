// tests/spawn-command-census.test.js
'use strict';

/**
 * Amicus starts the programs it depends on from their installed locations
 * (src/utils/program-path.js, process.execPath, src/utils/exe-search-guard.js). A census over
 * source text (comments stripped; nothing is run) of src/, bin/, electron/ and the two shipped
 * scripts: a child-process call (spawn, spawnSync, exec, execSync, execFile, execFileSync, fork,
 * or a crossSpawn call), bare or as a module method, whose FIRST argument is a bare string literal
 * must be on SANCTIONED with its reason, and every SANCTIONED row must still occur.
 * What a text scan cannot see: a command held in a variable or an object field (unzip.js ::
 * nativeUnzipPlan's powershell, ditto, unzip and tar; on-complete.js's user command), a command
 * chosen by a conditional expression, a call through an alias, and everything under
 * node_modules (the engine SDK names `opencode` and `taskkill` there; see
 * src/utils/engine-path-first.js). It is a tripwire for the plain form, not a proof.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SANCTIONED = {
  'src/sidecar/aliases-owner-gate.js :: git': "owner-mode checks of amicus's own checkout; the amicus package root is its working folder, and the exe-search guard keeps the lookup on PATH",
  'scripts/setup-hooks.js :: git': "configures hooks for amicus's own checkout; the amicus package root is its working folder; started only by postinstall, which applies the guard",
};
const CALL = /(?<![\w$])(?:[\w$]+\.)?(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|crossSpawn)\s*\(\s*(['"`])([^'"`]*)\2/g;

function jsFilesUnder(dir) {
  if (!fs.existsSync(dir)) { return []; }
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return e.name === 'node_modules' ? [] : jsFilesUnder(p); }
    return e.isFile() && e.name.endsWith('.js') ? [p] : [];
  });
}

/** Source text with block and line comments removed (approximate; strings keep their text). */
function code(file) {
  return fs.readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const census = (text) => [...text.matchAll(CALL)].map((m) => m[3]);

describe('the census scanner', () => {
  test('finds a bare literal command in any quote style, bare or as a module method', () => {
    expect(census("spawn('npm', a); cp.execFileSync(\"netstat\", b); fork(`x.js`)")).toEqual(['npm', 'netstat', 'x.js']);
  });

  test('ignores a command held in a variable or computed by a call', () => {
    expect(census("spawn(process.execPath, a); execFileSync(system32Exe('netstat'), b); spawn(npm.command, c)")).toEqual([]);
  });
});

describe('no amicus file starts a program by a bare literal name unless sanctioned', () => {
  const FILES = [
    ...['src', 'bin', 'electron'].flatMap((d) => jsFilesUnder(path.join(ROOT, d))),
    path.join(ROOT, 'scripts', 'postinstall.js'),
    path.join(ROOT, 'scripts', 'setup-hooks.js'),
  ];
  const found = FILES.flatMap((f) => census(code(f)).map((c) => `${rel(f)} :: ${c}`));

  test('every bare literal command is sanctioned', () => {
    expect(found.filter((k) => !SANCTIONED[k])).toEqual([]);
  });

  test('every sanctioned row still occurs (a stale row is removed, not kept)', () => {
    expect(Object.keys(SANCTIONED).filter((k) => !found.includes(k))).toEqual([]);
  });
});
