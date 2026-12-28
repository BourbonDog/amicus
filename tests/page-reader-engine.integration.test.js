'use strict';

/**
 * Issue 377: the ENGINE side of the backup page reader. tests/page-reader/hooks.test.js calls the hooks as this engine does; only
 * this proves that the pinned engine loads the plugin, calls both hooks and sends the model what they leave. Four engine starts in
 * a keyless sandbox, pages and model local, zero spend: tests/helpers/page-reader-engine-child.js says what each one is. An engine
 * bump that breaks a hook turns this red instead of silently giving seats the plain webfetch again.
 */

const { spawnSync } = require('child_process');
const path = require('path');

const CHILD = path.join(__dirname, 'helpers', 'page-reader-engine-child.js');
const PREFIX = 'PAGE_READER_JSON ';
let got;

beforeAll(() => {
  const r = spawnSync(process.execPath, [CHILD], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 240000, env: process.env, // the child re-sandboxes itself regardless
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const line = out.split(/\r?\n/).find((l) => l.startsWith(PREFIX));
  expect(line || out).toContain(PREFIX);
  got = JSON.parse(line.slice(PREFIX.length));
}, 300000);

const failed = (status, name) => `StatusCode: non 2xx status code (${status} GET SITE/${name})`;

test('a page that opens is what it is without the plugin: also an image, one the engine cuts, a short file, a slow one', () => {
  expect(got.plain.plugin).toBeUndefined();
  expect(Object.keys(got.plain.rows).sort()).toEqual(['big', 'broken', 'hops?n=126', 'img', 'json', 'nothing', 'ok', 'pdftalk', 'robots', 'signin', 'slow', 'untyped', 'utf8']);
  expect(got.plain.rows.broken.error).toBe('Decode error (200 GET SITE/broken)'); // the engine's own words
  expect(got.plain.rows.img.images).toEqual([expect.stringMatching(/^data:image\/png;base64,/)]);
  expect(got.plain.rows.big.metadata.truncated).toBe(true);
  const open = Object.entries(got.plain.rows).filter(([name]) => name !== 'broken');
  for (const [name, row] of open) {
    expect(row.status).toBe('completed');
    expect(row.model.length > 0).toBe(name !== 'nothing');
    expect(got.reader.rows[name]).toEqual({ ...row, metadata: { ...row.metadata, readBy: 'webfetch' }, outcome: { ...row.outcome, by: 'webfetch' } });
  }
});

test.each([
  ['404', 'PARALLEL', { why: failed(404, '404') }],
  ['403', 'FIRECRAWL', { why: failed(403, '403'), readerLimited: ['parallel'] }],
  ['redir404', 'PARALLEL', { why: failed(404, 'redir404') }],
  ['stalls', 'PARALLEL', { why: 'Request timed out' }],
  ['thin', 'PARALLEL', { why: 'The page had almost no text' }],
  ['broken', 'PARALLEL', { why: 'Decode error (200 GET SITE/broken)' }],
  ['pdf', 'FIRECRAWL', { why: 'The page is a PDF, which webfetch cannot read (GET SITE/pdf)' }],
])('%s reaches the model as the reader\'s text, from %s', (name, by, metadata) => {
  const row = got.reader.rows[name];
  expect(row).toMatchObject({ status: 'completed', url: `SITE/${name}`, title: `SITE/${name} (text/markdown)` });
  expect(row.model).toMatch(new RegExp(`^${by} read /${name} and more`));
  expect(row.metadata).toEqual({ truncated: false, readBy: by.toLowerCase(), ...metadata });
  expect(row.model.endsWith('\n\n[Only the first 30 of 41 pages of this PDF were read.]')).toBe(name === 'pdf');
});

test.each([
  ['401', 401, ''],
  ['500', 500, '; page reader: Parallel: the service answered 500; Firecrawl: the service answered 500'],
  ['private', 404, '; not sent to a page reader: the address is private or local'],
])('%s: the engine\'s error, and what the reader adds', (name, code, more) => {
  const message = `${failed(code, name)}${more}`;
  expect(got.reader.rows[name]).toMatchObject({ status: 'error', model: message, error: message, outcome: { status: 'failed', url: `SITE/${name}`, code } });
});

test('the shipped plugin is loaded beside the user\'s own, and its guard works inside the engine', () => {
  expect(got.shipped.plugin).toEqual([expect.stringMatching(/^file:\/\/\/.*\/src\/page-reader\/plugin\.mjs$/)]);
  expect(got.shipped.usersPluginLoaded).toBe(true);
  expect(got.shipped.rows.ok.metadata).toEqual({ truncated: false, readBy: 'webfetch' });
  expect(got.shipped.rows['404'].model).toBe(`${failed(404, '404')}; not sent to a page reader: the address is private or local`);
});

test('a user\'s own webfetch tool still answers, from the copy it is given', () => {
  expect(got.own.rows.ok).toMatchObject({ status: 'completed', metadata: { readBy: 'webfetch' } });
  expect(got.own.rows.ok.model).toMatch(/^OWN TOOL SITE\/ok <h1>Title<\/h1>/);
  expect(got.own.rows['404'].model).toMatch(/^OWN TOOL SITE\/404 PARALLEL read \/404/);
});

test('no model request holds raw PDF data or a copy\'s address, and no copy goes through the user\'s proxy', () => {
  for (const run of ['reader', 'shipped', 'own']) { expect(got[run]).toMatchObject({ pdfSent: false, copiesShown: 0 }); }
  expect(got.proxied).toEqual([]);
});
