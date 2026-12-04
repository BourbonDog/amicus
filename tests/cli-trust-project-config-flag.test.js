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

test.each(['true', '1', 'false', '0', 'yes', '', ' 1', 'TRUE'])(
  'an inline value (--trust-project-config=%j) is kept verbatim for the trust handler to judge', (v) => {
    const r = parseArgs(['start', `--trust-project-config=${v}`]);
    expect(r['trust-project-config']).toBe(v);
    expect(r._).toEqual(['start']);
  });

test('another boolean flag still discards an inline value (unchanged in this lane)', () => {
  expect(parseArgs(['start', '--json=false']).json).toBe(true);
});

test('the help names the commands that accept the flag, and that =false does not trust', () => {
  const u = getUsage('models');
  expect(u).toContain('start, continue,\nresume, fanout, council run, models --check --live); =false or =0 does not trust.');
});
