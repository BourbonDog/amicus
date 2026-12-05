'use strict';
/**
 * The observing fence tests (tests/fence-observe-*.test.js) watch production code through a spy on the
 * `fs` module's functions (tests/helpers/fs-decoy-spy.js). The spy sees a call only when the code looks
 * the function up on the module AT CALL TIME (`fs.readdirSync(p)`). tests/helpers/fs-decoy-spy.test.js
 * measured the forms it cannot see: an fs function captured into a variable before the spy installs
 * (destructured from require('fs'), or `const f = fs.statSync`), and a call through the native binding.
 * This static scan fails if any .js file under src/ or electron/ uses one of those forms, so no
 * production reader can escape the observing tests that way.
 *
 * What a static scan proves, and what it does not: it proves only that the listed TEXT forms are absent
 * (destructuring or aliasing a function of a module bound from require('fs'), 'node:fs',
 * 'fs/promises' or 'graceful-fs'; `process.binding` / `internalBinding`; `fs.glob`). It does not follow
 * data flow: a function reference handed through an object built elsewhere, a child process that reads
 * a path, or a native addon are outside what it can see. The allow-list names each reviewed exception.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FS_MODULE = String.raw`['"](?:node:)?(?:fs|fs\/promises|graceful-fs)['"]`;
/** `file:line` (as a text the line contains) of reviewed exceptions, with why each is observable. */
const ALLOWED = {
  // Looked up inside the function, at call time (after any spy installs): observable.
  'src/utils/session-index-prune.js': ['const statSync = deps.statSync || fs.statSync;'],
  // Node's table of open flags (a plain object of numbers), read for its values: no filesystem call is made through it.
  'src/utils/process-record-io.js': ["const constants = deps.constants || require('fs/promises').constants;"],
  'src/utils/run-file-write.js': ["function platformConstants() { return require('fs/promises').constants; }"],
};

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') { out.push(...jsFiles(p)); } } else if (e.name.endsWith('.js')) { out.push(p); }
  }
  return out;
}

/** Every use of an unobservable form in one source text: [line number, line]. */
function unobservable(text) {
  const aliases = new Set();
  for (const m of text.matchAll(new RegExp(String.raw`(?:const|let|var)\s+(\w+)\s*=\s*require\(${FS_MODULE}\)\s*;`, 'g'))) { aliases.add(m[1]); }
  const forms = [
    new RegExp(String.raw`\{[^}]*\}\s*=\s*require\(${FS_MODULE}\)`), // destructured from the module
    new RegExp(String.raw`require\(${FS_MODULE}\)\.(?:promises\.)?[a-z]\w*\b(?!\s*\()`), // a function taken off it
    /process\.binding\s*\(|internalBinding\s*\(/,
    /\bfs\.glob/,
  ];
  for (const a of aliases) {
    forms.push(new RegExp(String.raw`\{[^}]*\}\s*=\s*${a}(?:\.promises)?\s*[;,)]`)); // destructured from an alias
    forms.push(new RegExp(String.raw`(?<![\w.])${a}\.(?:promises\.)?(?!constants\b|Stats\b|Dirent\b|promises\b)[a-z]\w*\b(?!\s*\()(?!\s*\.)`));
  }
  const hits = [];
  text.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    if (/^\s*(\*|\/\*)/.test(line)) { return; } // a comment line
    if (forms.some((re) => re.test(code))) { hits.push([i + 1, line.trim()]); }
  });
  return hits;
}

test('no file under src/ or electron/ uses an fs form the observing spy cannot see', () => {
  const found = [];
  for (const file of [...jsFiles(path.join(ROOT, 'src')), ...jsFiles(path.join(ROOT, 'electron'))]) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    for (const [n, line] of unobservable(fs.readFileSync(file, 'utf-8'))) {
      if (!(ALLOWED[rel] || []).includes(line)) { found.push(`${rel}:${n}: ${line}`); }
    }
  }
  expect(found).toEqual([]);
});

describe('the scan itself: each unobservable form is found, the observable ones are not', () => {
  test.each([
    ["const { readdirSync } = require('fs');", true],
    ["const { promises: fsp } = require('node:fs');", true],
    ["const { readFile } = require('fs/promises');", true],
    ["const statSync = require('fs').statSync;", true],
    ["const fs = require('fs');\nconst look = fs.lstatSync;", true],
    ["const fs = require('fs');\nconst { existsSync } = fs;", true],
    ["const fs = require('fs');\nconst rd = fs.promises.readdir;", true],
    ["const b = process.binding('fs');", true],
    ["const fs = require('fs');\nfs.readdirSync(dir);", false],
    ["const fs = require('fs');\nawait fs.promises.readFile(p);", false],
    ["const fs = require('fs');\nif (fs.constants.O_RDONLY) {}", false],
    ["const raw = require('fs').readFileSync(p, 'utf-8');", false],
    ["const fsDefault = require('fs');\nconst io = deps.fs || fsDefault;", false],
  ])('%s', (text, flagged) => {
    expect(unobservable(text).length > 0).toBe(flagged);
  });
});
