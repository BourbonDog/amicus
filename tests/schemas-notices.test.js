// tests/schemas-notices.test.js
'use strict';

/**
 * run.schema.json and council-run.schema.json declare the top-level `notices` array: strings only.
 * A fresh Ajv instance per compile, with the options tests/schemas.test.js uses.
 */
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv/dist/2020');
const { buildRunResult } = require('../src/utils/result-schema');

const compile = (name) => new Ajv({ allErrors: true, strict: true })
  .compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', `${name}.schema.json`), 'utf-8')));

test.each([
  ['run', buildRunResult({ taskId: 't1', metadata: { status: 'complete', model: 'a/b' }, summary: 's' })],
  ['council-run', { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'complete', stages: [], bench: ['gemini', 'gpt'], chair: 'deepseek' }],
])('%s: a notices array of strings validates; a non-string entry does not', (name, doc) => {
  const validate = compile(name);
  expect(validate(doc)).toBe(true);
  expect(validate({ ...doc, notices: ['project-level engine configuration was not loaded.'] })).toBe(true);
  expect(validate({ ...doc, notices: [1] })).toBe(false);
});
