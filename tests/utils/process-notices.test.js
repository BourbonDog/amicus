// tests/utils/process-notices.test.js
'use strict';

/** src/utils/process-notices.js: what a CLI process wrote to stderr that its --json document must also carry. */
const P = require('../../src/utils/process-notices');

afterEach(() => { P.resetProcessNotices(); });

test('a recorded line loses its Notice: prefix and trailing newline, and is kept once', () => {
  P.recordProcessNotice('Notice: project-level engine configuration was not loaded.\n');
  P.recordProcessNotice('Notice: project-level engine configuration was not loaded.');
  P.recordProcessNotice('');
  P.recordProcessNotice(undefined);
  expect(P.processNotices()).toEqual(['project-level engine configuration was not loaded.']);
});

test('mergeNotices: the given sentences first, then this process\'s, each once; non-strings dropped', () => {
  P.recordProcessNotice('Notice: b');
  expect(P.mergeNotices(['a', '', null, 7, 'a', 'b'])).toEqual(['a', 'b']);
  expect(P.mergeNotices(undefined)).toEqual(['b']);
});

test('withProcessNotices: nothing to carry returns the document itself; otherwise a copy with notices', () => {
  const doc = { type: 'run' };
  expect(P.withProcessNotices(doc)).toBe(doc);
  P.recordProcessNotice('Notice: x.');
  const out = P.withProcessNotices(doc, ['first']);
  expect(out).toEqual({ type: 'run', notices: ['first', 'x.'] });
  expect(doc).toEqual({ type: 'run' }); // never mutated
  expect(P.withProcessNotices({ notices: ['own'] }).notices).toEqual(['own', 'x.']);
});

test('recordingWriter writes the line and records it', () => {
  const written = [];
  P.recordingWriter((l) => written.push(l))('Notice: y.\n');
  expect(written).toEqual(['Notice: y.\n']);
  expect(P.processNotices()).toEqual(['y.']);
});
