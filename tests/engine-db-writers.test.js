// tests/engine-db-writers.test.js
'use strict';

/**
 * BourbonDog/amicus issue 364 step 1, council PR 365 (A1/B1/C1/D1, all four seats): a session that records an engine
 * session id must also record the database file it lives in (`engineDb`), or an interactive resume reads it as made
 * before isolation and opens the shared file, where the session is not. The first build missed one writer (a fan-out
 * leg's patch), so this is a roster over source text, in the idiom of tests/engine-start-sites.test.js: every file in
 * src/ that assigns `opencodeSessionId` must be classified below, and every one classified as writing it into a
 * session's metadata must call engineDbRecord. A new writer fails here until someone classifies it.
 *
 * What a text scan cannot see: a key built at run time, or a write through an alias. A tripwire, not a proof.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/** Files that write `opencodeSessionId` into a session's metadata.json: each must record engineDb with it. */
const METADATA_WRITERS = {
  'src/sidecar/start.js': 'the CLI start: meta.opencodeSessionId after the run',
  'src/mcp-server.js': 'the MCP shared-server path writes the session metadata itself',
  'src/sidecar/fanout-leg.js': 'a fan-out or council leg patch (a leg is a resumable session)',
};
/** Files that assign it to something that is not a session's metadata. */
const NOT_METADATA = {
  'src/headless.js': 'the run result runHeadless returns',
  'src/sidecar/interactive.js': 'the run result runInteractive returns (start.js records it)',
  'src/sidecar/resume.js': 'an option handed to runInteractive',
  'src/utils/result-schema.js': 'the emitted run document field',
};

function jsFilesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return jsFilesUnder(p); }
    return e.isFile() && e.name.endsWith('.js') ? [p] : [];
  });
}
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

describe('every source file that records an engine session id is classified', () => {
  const assigning = jsFilesUnder(path.join(ROOT, 'src'))
    .filter((f) => /opencodeSessionId\s*[:=](?!=)/.test(stripComments(fs.readFileSync(f, 'utf8'))))
    .map((f) => path.relative(ROOT, f).split(path.sep).join('/'))
    .sort();

  it('the files that assign opencodeSessionId are exactly the classified ones', () => {
    expect(assigning).toEqual(Object.keys({ ...METADATA_WRITERS, ...NOT_METADATA }).sort());
  });

  it.each(Object.keys(METADATA_WRITERS))('%s records engineDb beside it (engineDbRecord)', (rel) => {
    const src = stripComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    expect(src).toMatch(/engineDbRecord\(/);
  });
});
