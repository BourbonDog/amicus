// tests/entry-exe-search-guard.test.js
'use strict';

/**
 * Every amicus entry process applies the exe-search guard before anything else
 * (src/utils/exe-search-guard.js :: applyExeSearchGuard). A check over each entry's source text
 * (the shebang, comments and 'use strict' removed; nothing is run): its first statement is the
 * guard call. Entries are enumerated, not listed by hand: package.json `bin` targets, the
 * scripts/*.js files package.json `files` ships, and every electron/<x>.js that a src/ file
 * launches as Electron's main script (path.join(__dirname, '..', '..', 'electron', '<x>.js')).
 * What a text scan cannot see: an entry launched some other way (a computed path). It is a
 * tripwire for new entries of these kinds, not a proof.
 * scripts/setup-hooks.js is copied alone by its own tests (tests/setup-hooks.test.js ::
 * installScript), so it cannot require src/: it applies the same rule inline, and the check
 * accepts exactly that line for it.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const pkg = require('../package.json');
const GUARD = path.join(ROOT, 'src', 'utils', 'exe-search-guard');
const INLINE = "if (process.platform === 'win32') { process.env.NoDefaultCurrentDirectoryInExePath = '1'; }";
const toPosix = (p) => p.split(path.sep).join('/');

function jsFilesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return e.name === 'node_modules' ? [] : jsFilesUnder(p); }
    return e.isFile() && e.name.endsWith('.js') ? [p] : [];
  });
}

function entries() {
  const set = new Set(Object.values(pkg.bin).map((p) => toPosix(path.normalize(p))));
  for (const f of pkg.files) { if (/^scripts\/[^/*]+\.js$/.test(f)) { set.add(f); } }
  const launch = /path\.join\(__dirname,\s*'\.\.',\s*'\.\.',\s*'electron',\s*'([^']+\.js)'\)/g;
  for (const f of jsFilesUnder(path.join(ROOT, 'src'))) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(launch)) { set.add(`electron/${m[1]}`); }
  }
  return [...set].sort();
}

function firstStatement(file) {
  return fs.readFileSync(file, 'utf8')
    .replace(/^#!.*\n/, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
    .split('\n').map((l) => l.trim())
    .filter((l) => l !== '' && l !== "'use strict';")[0];
}

function expectedFirst(entry) {
  if (entry === 'scripts/setup-hooks.js') { return INLINE; }
  let rel = toPosix(path.relative(path.dirname(path.join(ROOT, entry)), GUARD));
  if (!rel.startsWith('.')) { rel = `./${rel}`; }
  return `require('${rel}').applyExeSearchGuard();`;
}

describe('every amicus entry process applies the exe-search guard first', () => {
  test('the entries found are bin/amicus.js, electron/main.js, scripts/postinstall.js and scripts/setup-hooks.js', () => {
    expect(entries()).toEqual(['bin/amicus.js', 'electron/main.js', 'scripts/postinstall.js', 'scripts/setup-hooks.js']);
  });

  test.each(entries())('%s: its first statement is the guard', (entry) => {
    expect(firstStatement(path.join(ROOT, entry))).toBe(expectedFirst(entry));
  });
});
