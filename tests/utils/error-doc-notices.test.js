// tests/utils/error-doc-notices.test.js
'use strict';

/**
 * The --json error envelope (utils/error-doc.js) gains a top-level `notices` array when there is
 * something to carry: the notices its caller hands it, then this process's (utils/process-notices.js).
 * failJson builds every validation and budget refusal of start, continue, resume, fanout and council
 * run through it. Each schema check compiles with a fresh Ajv instance (as tests/schemas.test.js).
 */
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv/dist/2020');
const { buildErrorDoc, failJson } = require('../../src/utils/error-doc');
const P = require('../../src/utils/process-notices');

afterEach(() => { P.resetProcessNotices(); jest.restoreAllMocks(); });

// GREEN at base (preservation): named mutant NOTICESALWAYS (process-notices.js) reddens it.
test('nothing to carry: the envelope is exactly as before', () => {
  expect(Object.keys(buildErrorDoc({ code: 'BAD_ARGS', message: 'm' }))).toEqual(['schemaVersion', 'type', 'ok', 'error']);
});

test('the notices handed in come first, then this process\'s', () => {
  P.recordProcessNotice('Notice: project-level engine configuration was not loaded.');
  expect(buildErrorDoc({ code: 'BAD_ARGS', message: 'm', notices: ['seat x was not seated — r'] }).notices)
    .toEqual(['seat x was not seated — r', 'project-level engine configuration was not loaded.']);
});

test('failJson --json: a budget refusal carries this process\'s notices; stdout is one JSON document', () => {
  P.recordProcessNotice('Notice: project-level engine configuration was not loaded.');
  const out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  expect(failJson(true, { code: 'BUDGET_EXCEEDED', message: 'Error: budget gate refused the run', hint: 'h' })).toBe(1);
  expect(out).toHaveBeenCalledTimes(1);
  const doc = JSON.parse(out.mock.calls.map((c) => String(c[0])).join(''));
  expect(doc.error.code).toBe('BUDGET_EXCEEDED');
  expect(doc.notices).toEqual(['project-level engine configuration was not loaded.']);
  expect(err).not.toHaveBeenCalled(); // the notice itself went to stderr when it was recorded, not again here
});

// GREEN at base (preservation): human mode never prints the field.
test('failJson human mode is unchanged (the notice already went to stderr)', () => {
  P.recordProcessNotice('Notice: x.');
  const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  failJson(false, { code: 'BAD_ARGS', message: 'Error: bad', hint: null });
  expect(err.mock.calls.map((c) => String(c[0]))).toEqual(['Error: bad\n']);
});

test('error.schema.json declares notices: strings only', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../../schemas/error.schema.json'), 'utf-8'));
  const validate = new Ajv({ allErrors: true, strict: true }).compile(schema);
  P.recordProcessNotice('Notice: x.');
  const doc = buildErrorDoc({ code: 'BAD_ARGS', message: 'm' });
  expect(doc.notices).toEqual(['x.']);
  expect(validate(doc)).toBe(true);
  expect(validate({ ...doc, notices: [1] })).toBe(false);
});
