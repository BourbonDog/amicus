'use strict';

const { agentForRole, directoryForRole } = require('../../src/council/launch-role');

const THREE = { 'council-seat': {}, 'council-support': {}, 'council-judge': {} };
const TWO = { 'council-seat': {}, 'council-support': {} };

describe('agentForRole', () => {
  test('seat maps to council-seat', () => {
    expect(agentForRole('seat', THREE)).toBe('council-seat');
    expect(agentForRole('seat', TWO)).toBe('council-seat');
  });

  test('judge maps to council-judge only when that agent is registered', () => {
    expect(agentForRole('judge', THREE)).toBe('council-judge');
  });

  test('judge falls back to council-support when council-judge is not registered', () => {
    expect(agentForRole('judge', TWO)).toBe('council-support');
  });

  test.each([[undefined], ['chair'], ['repair'], ['debate'], ['']])(
    'role %p maps to council-support', (role) => {
      expect(agentForRole(role, THREE)).toBe('council-support');
    });
});

describe('directoryForRole', () => {
  const base = { project: 'P', directory: 'D' };

  test('a seat launch uses opts.directory', () => {
    expect(directoryForRole({ ...base, role: 'seat' }, 'council-seat')).toBe('D');
  });

  test('a judge launch on council-judge uses opts.directory', () => {
    expect(directoryForRole({ ...base, role: 'judge' }, 'council-judge')).toBe('D');
  });

  test('a judge launch that fell back to council-support stays in opts.project', () => {
    expect(directoryForRole({ ...base, role: 'judge' }, 'council-support')).toBe('P');
  });

  test('a judge launch under an agent override stays in opts.project', () => {
    expect(directoryForRole({ ...base, role: 'judge' }, 'Build')).toBe('P');
  });

  test.each([[undefined], ['chair'], ['repair']])('role %p ignores opts.directory', (role) => {
    expect(directoryForRole({ ...base, role }, 'council-support')).toBe('P');
    expect(directoryForRole({ ...base, role }, 'council-judge')).toBe('P');
  });

  test.each([[undefined], ['']])('an empty directory %p falls back to opts.project', (directory) => {
    expect(directoryForRole({ project: 'P', directory, role: 'seat' }, 'council-seat')).toBe('P');
    expect(directoryForRole({ project: 'P', directory, role: 'judge' }, 'council-judge')).toBe('P');
  });
});

// #307 step 4 Task 13: what a leg's system text names on its Project line. A leg the engine runs in the copy is
// told COPY_PROJECT_TEXT, which never contains the copy's path (spec 2026-12-05, step 3a builder call: the
// snapshot's absolute path is never put in a prompt). On a run with no copy, a seat working in a folder other than
// `opts.project` (the live project, for a local `--tools` id) is told LIVE_PROJECT_TEXT, also with no path; every
// other leg is told `opts.project`, exactly as before.
describe('projectTextForRole', () => {
  const { projectTextForRole, COPY_PROJECT_TEXT, LIVE_PROJECT_TEXT } = require('../../src/council/launch-role');
  const base = { project: 'P', directory: 'COPY' };

  test('COPY_PROJECT_TEXT is the fixed wording, with no path in it', () => {
    expect(COPY_PROJECT_TEXT).toBe('the folder you are working in (a copy of the project under review)');
  });

  test('a seat launch in the copy is told COPY_PROJECT_TEXT, never the copy path', () => {
    const text = projectTextForRole({ ...base, role: 'seat' }, 'council-seat', 'COPY');
    expect(text).toBe(COPY_PROJECT_TEXT);
    expect(text).not.toContain('COPY');
  });

  test('a judge or debate launch running as council-judge in the copy is told COPY_PROJECT_TEXT, never the copy path', () => {
    const text = projectTextForRole({ ...base, role: 'judge' }, 'council-judge', 'COPY');
    expect(text).toBe(COPY_PROJECT_TEXT);
    expect(text).not.toContain('COPY');
  });

  test('a no-tools judge (fell back to council-support) keeps opts.project', () => {
    expect(projectTextForRole({ ...base, role: 'judge' }, 'council-support', 'COPY')).toBe('P');
  });

  test.each([[undefined], ['chair'], ['repair']])('role %p keeps opts.project on a copy run', (role) => {
    expect(projectTextForRole({ ...base, role }, 'council-support', 'COPY')).toBe('P');
    expect(projectTextForRole({ project: 'P', role }, 'council-support', 'COPY')).toBe('P');
  });

  test.each([[null], [undefined], ['']])('with no copy (%p) a seat in the live folder is told LIVE_PROJECT_TEXT, never the path', (tree) => {
    const text = projectTextForRole({ project: 'P', directory: 'LIVE', role: 'seat' }, 'council-seat', tree);
    expect(text).toBe(LIVE_PROJECT_TEXT);
    expect(text).not.toContain('LIVE');
  });

  test('with no copy, a judge, the chair, a repair and a seat with no folder keep opts.project', () => {
    // council-judge with a directory: directoryForRole redirects this judge, so only the seat conjunct keeps it on P.
    expect(projectTextForRole({ project: 'P', directory: 'LIVE', role: 'judge' }, 'council-judge', null)).toBe('P');
    expect(projectTextForRole({ project: 'P', directory: 'LIVE', role: 'chair' }, 'council-support', null)).toBe('P');
    expect(projectTextForRole({ project: 'P', directory: 'LIVE', role: 'repair' }, 'council-support', null)).toBe('P');
    expect(projectTextForRole({ project: 'P', role: 'seat' }, 'council-seat', null)).toBe('P');
  });

  test('a seat whose folder is not the copy keeps opts.project', () => {
    expect(projectTextForRole({ project: 'P', directory: 'LIVE', role: 'seat' }, 'council-seat', 'COPY')).toBe('P');
  });
});
