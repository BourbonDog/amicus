'use strict';

/** --trust-project-config is a known boolean CLI flag, named in every engine command's help. */
const { parseArgs, getUsage } = require('../src/cli');
const { unknownFlags } = require('../src/utils/known-flags');

test('is boolean: it never takes the next token as its value', () => {
  const r = parseArgs(['start', '--trust-project-config', 'x']);
  expect(r['trust-project-config']).toBe(true);
  expect(r._).toEqual(['start', 'x']);
});

test('is a known flag', () => {
  expect(unknownFlags(parseArgs(['start', '--trust-project-config']))).toEqual([]);
});

test.each(['start', 'fanout', 'continue', 'resume', 'council'])('`%s --help` names all three ways to trust', (cmd) => {
  const u = getUsage(cmd);
  expect(u).toContain('--trust-project-config');
  expect(u).toContain('AMICUS_TRUST_PROJECT_CONFIG=1');
  expect(u).toContain('"trustProjectConfig": true');
});
