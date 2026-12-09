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
