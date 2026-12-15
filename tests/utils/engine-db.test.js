'use strict';

/**
 * BourbonDog/amicus issue 364, step 1: amicus's engines keep their sessions in their OWN database
 * file (OPENCODE_DB=amicus.db), not the opencode.db every other OpenCode on the machine shares.
 * This file pins the module's three rules; tests/opencode-client-engine-db.test.js pins the spawn.
 */

const {
  ENGINE_DB_ENV, ENGINE_DB_NAME, normalizeEngineDb, withEngineDb, engineDbForResume, engineDbRecord,
} = require('../../src/utils/engine-db');

describe('explainSharedFileResumeFailure (council PR 365 C2)', () => {
  const { explainSharedFileResumeFailure } = require('../../src/utils/engine-db');
  const failed = { completed: false, error: 'Failed to start server: Server exited with code 1 … file is not a database' };

  it('a shared-file resume whose engine failed on the database file says why and names what still works', () => {
    const out = explainSharedFileResumeFailure(null, failed, 'abc12345');
    expect(out.error.startsWith(failed.error)).toBe(true);
    expect(out.error).toContain('made before Amicus kept its own engine database');
    // C4: `continue` refuses without --prompt, so the suggested command carries one.
    expect(out.error).toContain('`amicus continue abc12345 --prompt "<your next message>"`');
    expect(out.error).toContain('`amicus resume abc12345 --no-ui`');
    // B1/C3/D1: no cause is asserted beyond what the error shows.
    expect(out.error).not.toMatch(/converts it in place|converted/);
    expect(out.completed).toBe(false);
    expect(failed.error).not.toContain('Amicus kept'); // the original object is not mutated
  });

  it.each([
    'Failed to start server: … unable to open database file',
    'Failed to start server: … SQLiteError: no such column: project_id',
    'Failed to start server: … database disk image is malformed',
  ])('every database-shaped start error gets the explanation: %s', (error) => {
    expect(explainSharedFileResumeFailure(null, { error }, 'abc12345').error).toContain('Amicus kept its own engine database');
  });

  // Council PR 365 round 2, B1/C3/D1. Named mutant "ANYSTARTFAILURE": drop the DATABASE_START_ERROR test.
  it.each([
    ['a resume on amicus.db', ENGINE_DB_NAME, failed],
    ['a different error', null, { error: 'Session setup failed: boom' }],
    ['a missing engine program', null, { error: 'Failed to start server: OpenCode engine not found. Searched: …' }],
    ['a config the engine rejects', null, { error: 'Failed to start server: Configuration is invalid at …/opencode.json ↳ V2 permissions are not supported' }],
    ['a busy port', null, { error: 'Failed to start server: listen EADDRINUSE 127.0.0.1:4096' }],
    ['no error', null, { completed: true, summary: 'ok' }],
    ['no result', null, undefined],
  ])('%s is returned unchanged', (_label, db, result) => {
    expect(explainSharedFileResumeFailure(db, result, 'abc12345')).toBe(result);
  });
});

describe('engineDbRecord', () => {
  it('an engine on amicus\'s own file records it', () => {
    expect(engineDbRecord(ENGINE_DB_NAME)).toBe(ENGINE_DB_NAME);
  });
  it('a handle that does not carry the field still started on amicus\'s own file (startServer\'s default)', () => {
    expect(engineDbRecord(undefined)).toBe(ENGINE_DB_NAME);
  });
  it('an engine on the shared file records nothing, so the session keeps reading as made before isolation', () => {
    expect(engineDbRecord(null)).toBeUndefined();
  });
  it('a record and the resume rule round-trip', () => {
    const meta = { opencodeSessionId: 'ses_1' };
    const rec = engineDbRecord(ENGINE_DB_NAME);
    if (rec !== undefined) { meta.engineDb = rec; }
    expect(engineDbForResume(meta)).toBe(ENGINE_DB_NAME);
    const legacy = { opencodeSessionId: 'ses_1' };
    const none = engineDbRecord(null);
    if (none !== undefined) { legacy.engineDb = none; }
    expect(engineDbForResume(legacy)).toBeNull();
  });
});

describe('engine-db constants', () => {
  it('names the engine variable and a bare file name (the engine joins a bare name to its data folder)', () => {
    expect(ENGINE_DB_ENV).toBe('OPENCODE_DB');
    expect(ENGINE_DB_NAME).toBe('amicus.db');
    // A bare name: no folder part, so the engine never needs a folder amicus would have to create.
    expect(ENGINE_DB_NAME).not.toMatch(/[\\/]/);
  });
});

describe('normalizeEngineDb', () => {
  it('undefined means amicus\'s own file', () => {
    expect(normalizeEngineDb(undefined)).toBe(ENGINE_DB_NAME);
  });
  it('null means the shared file (the engine\'s default), kept for sessions made before isolation', () => {
    expect(normalizeEngineDb(null)).toBeNull();
  });
  it('accepts amicus\'s own name', () => {
    expect(normalizeEngineDb(ENGINE_DB_NAME)).toBe(ENGINE_DB_NAME);
  });
  it.each([
    ['an absolute path', '/tmp/x.db'],
    ['another name', 'other.db'],
    ['an empty string', ''],
    ['a number', 1],
    ['an object', {}],
  ])('refuses %s: only names amicus writes ever reach the engine', (_label, value) => {
    expect(() => normalizeEngineDb(value)).toThrow(/engineDb/);
  });
});

describe('withEngineDb', () => {
  it('sets the variable while fn runs and removes it after, when it was absent', () => {
    const env = {};
    let seen;
    const out = withEngineDb(ENGINE_DB_NAME, () => { seen = env[ENGINE_DB_ENV]; return 'ret'; }, env);
    expect(seen).toBe(ENGINE_DB_NAME);
    expect(out).toBe('ret');
    // `delete`, not `= undefined`: an undefined assignment on process.env stores the string 'undefined'.
    expect(Object.prototype.hasOwnProperty.call(env, ENGINE_DB_ENV)).toBe(false);
  });

  it('overrides a value the user exported, for the call only, and restores it', () => {
    const env = { [ENGINE_DB_ENV]: '/home/u/my-opencode.db' };
    let seen;
    withEngineDb(ENGINE_DB_NAME, () => { seen = env[ENGINE_DB_ENV]; }, env);
    expect(seen).toBe(ENGINE_DB_NAME);
    expect(env[ENGINE_DB_ENV]).toBe('/home/u/my-opencode.db');
  });

  it('restores the variable when fn throws', () => {
    const env = {};
    expect(() => withEngineDb(ENGINE_DB_NAME, () => { throw new Error('boom'); }, env)).toThrow('boom');
    expect(Object.prototype.hasOwnProperty.call(env, ENGINE_DB_ENV)).toBe(false);
  });

  it('returns a promise without awaiting it, and has restored before it settles', async () => {
    const env = {};
    const out = withEngineDb(ENGINE_DB_NAME, () => Promise.resolve(env[ENGINE_DB_ENV]), env);
    expect(env[ENGINE_DB_ENV]).toBeUndefined();
    await expect(out).resolves.toBe(ENGINE_DB_NAME);
  });

  it('null (the shared file) leaves the env untouched, an exported value included', () => {
    const env = { [ENGINE_DB_ENV]: '/home/u/my-opencode.db' };
    let seen;
    withEngineDb(null, () => { seen = env[ENGINE_DB_ENV]; }, env);
    expect(seen).toBe('/home/u/my-opencode.db');
    const bare = {};
    withEngineDb(null, () => { seen = Object.prototype.hasOwnProperty.call(bare, ENGINE_DB_ENV); }, bare);
    expect(seen).toBe(false);
  });

  it('defaults to process.env', () => {
    const had = Object.prototype.hasOwnProperty.call(process.env, ENGINE_DB_ENV);
    const saved = process.env[ENGINE_DB_ENV];
    delete process.env[ENGINE_DB_ENV];
    try {
      let seen;
      withEngineDb(ENGINE_DB_NAME, () => { seen = process.env[ENGINE_DB_ENV]; });
      expect(seen).toBe(ENGINE_DB_NAME);
      expect(process.env[ENGINE_DB_ENV]).toBeUndefined();
    } finally {
      if (had) { process.env[ENGINE_DB_ENV] = saved; } else { delete process.env[ENGINE_DB_ENV]; }
    }
  });
});

describe('engineDbForResume', () => {
  it('a session recorded on amicus\'s own file resumes on it', () => {
    expect(engineDbForResume({ opencodeSessionId: 'ses_1', engineDb: ENGINE_DB_NAME })).toBe(ENGINE_DB_NAME);
  });

  it('a session recorded before isolation (no engineDb) resumes on the shared file', () => {
    expect(engineDbForResume({ opencodeSessionId: 'ses_1' })).toBeNull();
  });

  it('with no engine session to reconnect to, a resume uses amicus\'s own file', () => {
    expect(engineDbForResume({})).toBe(ENGINE_DB_NAME);
    expect(engineDbForResume({ engineDb: ENGINE_DB_NAME })).toBe(ENGINE_DB_NAME);
    expect(engineDbForResume(null)).toBe(ENGINE_DB_NAME);
    expect(engineDbForResume(undefined)).toBe(ENGINE_DB_NAME);
  });

  it.each([
    ['an absolute path', '/etc/x.db'],
    ['another name', 'opencode.db'],
    ['null', null],
    ['a number', 7],
  ])('a recorded value amicus never writes (%s) is never handed to the engine: amicus\'s own file', (_label, value) => {
    expect(engineDbForResume({ opencodeSessionId: 'ses_1', engineDb: value })).toBe(ENGINE_DB_NAME);
  });
});
