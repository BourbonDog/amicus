// tests/mcp-child-spawn-census.test.js
'use strict';

/**
 * Every amicus child the MCP server starts goes through mcp-server.js :: spawnSidecarProcess, and so
 * through src/mcp-child-argv.js :: buildChildArgv. This is a TEXT scan of every .js file under src/
 * and electron/ for the ordinary ways of starting the amicus CLI: naming the bin script
 * (`'bin', 'amicus.js'` or `bin/amicus.js`), `process.execPath`, or a spawn/exec/execFile/fork call
 * whose command is a literal amicus name (or npx). Each file that matches must be listed below with
 * its reason, and in mcp-server.js the one spawn call must sit inside spawnSidecarProcess, after
 * buildChildArgv.
 *
 * LIMITS, honestly: it reads source text, line by line, skipping lines that start a comment. A
 * command assembled from computed strings, a bin path built another way, a child_process function
 * reached through an alias, or a call split across lines escapes it; it judges files, not call
 * graphs. It is a tripwire for the usual way a new spawn gets added, not a proof that none exists.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ALLOWED = {
  'src/mcp-server.js': 'spawnSidecarProcess: every child an MCP tool starts, through buildChildArgv',
  'src/utils/alias-notice.js': 'a detached `models --refresh` with fixed arguments; no tool-supplied value',
  'src/utils/doctor-curated-pins-check.js': 'a command line printed for the user to type; never spawned',
};
const PATTERNS = [
  /['"]bin['"]\s*,\s*['"]amicus\.js['"]/,
  /bin\/amicus\.js/,
  /process\.execPath/,
  /\b(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(\s*['"`](amicus|am|sidecar|claude-sidecar|npx)['"`]/,
];

function walk(rel) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    if (e.name === 'node_modules') { continue; }
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) { out.push(...walk(child)); } else if (e.name.endsWith('.js')) { out.push(child); }
  }
  return out;
}
const code = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf-8')
  .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

test('only the listed files start the amicus CLI', () => {
  const hits = [...walk('src'), ...walk('electron')].filter((f) => PATTERNS.some((p) => p.test(code(f))));
  expect(hits.sort()).toEqual(Object.keys(ALLOWED).sort());
});

test('in mcp-server.js the one spawn call sits inside spawnSidecarProcess, after buildChildArgv', () => {
  const src = code('src/mcp-server.js');
  expect((src.match(/\bspawn\(/g) || []).length).toBe(1);
  const start = src.indexOf('function spawnSidecarProcess(');
  const end = src.indexOf('\n}\n', start);
  const body = src.slice(start, end);
  expect(body.indexOf('buildChildArgv(args)')).toBeGreaterThan(-1);
  expect(body.indexOf('spawn(process.execPath, [sidecarBin, ...childArgs]')).toBeGreaterThan(body.indexOf('buildChildArgv(args)'));
});
