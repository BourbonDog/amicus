/**
 * @module engine-db
 * amicus's engines keep their sessions in their own database file, amicus.db, not the shared opencode.db.
 * (BourbonDog/amicus issue 364, step 1.)
 *
 * WHY. OpenCode keeps its sessions in one SQLite file, `<data>/opencode/opencode.db`, and every OpenCode on
 * the machine opens it: the user's own OpenCode and, before this module, every engine amicus started.
 * OpenCode 2 migrates that file in place, and a 1.x engine on a migrated file then fails
 * (`SQLiteError: no such column: project_id`; upstream issues 42170 and 57202, closed with "update to v2").
 * A user who installed OpenCode 2 would have broken amicus with no amicus change at all.
 *
 * HOW. The engine reads OPENCODE_DB from the env it is SPAWNED with (packages/core/src/database/database.ts):
 * an absolute path or `:memory:` is used as given, any other value is joined to the engine's data folder.
 * amicus sets the bare name `amicus.db`, so the file sits beside the shared one, in
 * `<data>/opencode/amicus.db`, and follows XDG_DATA_HOME exactly as the engine's other files do. A bare name,
 * not an absolute path: the engine makes its data folder itself, while an absolute path whose folder is
 * missing stops the engine at start ("unable to open database file", measured). The variable is set around
 * the synchronous spawn only and restored before anything is awaited, the pattern of
 * engine-output-flag.js :: withOutputTokenFlag, so it never reaches the caller's env or any other child
 * amicus starts. An OPENCODE_DB the user exported is overridden for amicus's engines only.
 *
 * MEASURED keyless on 2026-12-14 (opencode 1.18.15, Windows 11; the probe is scripts/probe-engine-db.js, its
 * CI canary tests/probe-engine-db-canary.integration.test.js):
 *  - the named file is created, and the shared opencode.db with its -wal/-shm files stays byte-identical;
 *  - each file lists only its own sessions, in both directions;
 *  - a restart on the same file keeps the session, and a follow-up prompt on it works;
 *  - a bare name lands in `<data>/opencode/`;
 *  - with the shared file unusable, an engine without the variable exits at start ("file is not a
 *    database"), and with it the engine works and leaves the shared file alone;
 *  - credentials still load: in 1.x they are a file (`auth.json`), not a table.
 * NOT moved by it: the engine's log, tool output and snapshots stay in `<data>/opencode/`.
 *
 * OLD SESSIONS. An interactive `resume` reconnects to the engine session the first run made, so it has to
 * open the file that session lives in. A session amicus records from now on carries `engineDb`. One with an
 * engine session and no `engineDb` was made by an amicus that used the shared file (any earlier version, or
 * an older copy installed beside this one, such as the MCP server's npx copy), so its resume starts the
 * engine the old way: with the env as it is now, so an OPENCODE_DB the user still has set applies (nothing records
 * the value the session was made under, as before isolation). A recorded value amicus never writes is never handed
 * to the engine (metadata is a file on disk): that session resumes on amicus's own file. The reverse is not covered:
 * an older amicus copy does not read `engineDb`, so it cannot resume interactively a session this version made.
 */
'use strict';

/** The variable the engine reads its database location from. */
const ENGINE_DB_ENV = 'OPENCODE_DB';
/** amicus's own engine database: a bare name, which the engine joins to its data folder. */
const ENGINE_DB_NAME = 'amicus.db';

/**
 * The engine database a start asks for. `undefined` (the normal case) is amicus's own file; `null` is the
 * engine's default, the shared file, kept for resuming sessions made before isolation. Anything else is a
 * programming error and throws, so no other value can ever reach the engine.
 * @param {*} value options.engineDb as a caller passed it
 * @returns {string|null}
 */
function normalizeEngineDb(value) {
  if (value === undefined) { return ENGINE_DB_NAME; }
  if (value === null || value === ENGINE_DB_NAME) { return value; }
  throw new TypeError(`engineDb must be ${JSON.stringify(ENGINE_DB_NAME)} or null, got ${JSON.stringify(value)}`);
}

/**
 * Run `fn` with OPENCODE_DB set to `engineDb` in `env`, restoring the previous state (absent, or the value
 * the user exported) before returning, whether `fn` returned a value, returned a promise or threw. With
 * `null` (the shared file) `fn` runs with the env untouched, which is exactly how amicus started engines
 * before isolation.
 *
 * `delete`, not `= undefined`: assigning undefined to a process.env key stores the string 'undefined'.
 * @template T
 * @param {string|null} engineDb a normalizeEngineDb result
 * @param {() => T} fn called synchronously, exactly once
 * @param {NodeJS.ProcessEnv} [env] defaults to process.env, the env the SDK spreads into the spawn
 * @returns {T} whatever fn returned (a promise is returned, never awaited here)
 */
function withEngineDb(engineDb, fn, env = process.env) {
  if (engineDb === null) { return fn(); }
  const had = Object.prototype.hasOwnProperty.call(env, ENGINE_DB_ENV);
  const saved = env[ENGINE_DB_ENV];
  env[ENGINE_DB_ENV] = engineDb;
  try {
    return fn();
  } finally {
    if (had) { env[ENGINE_DB_ENV] = saved; } else { delete env[ENGINE_DB_ENV]; }
  }
}

/**
 * The engine database a resume must open, read from the session's metadata.
 *  - an engine session recorded with amicus's own name: that file;
 *  - an engine session recorded with no `engineDb` at all: null, the shared file it was made in;
 *  - no engine session to reconnect to, or a recorded value amicus never writes: amicus's own file.
 * @param {object|null|undefined} metadata the session's metadata.json
 * @returns {string|null}
 */
function engineDbForResume(metadata) {
  if (!metadata || !metadata.opencodeSessionId) { return ENGINE_DB_NAME; }
  if (!Object.prototype.hasOwnProperty.call(metadata, 'engineDb')) { return null; }
  return ENGINE_DB_NAME;
}

/**
 * The `engineDb` a session's record carries for the engine that made its engine session. `null` (an
 * engine on the shared file) records nothing, so the session keeps reading as made before isolation.
 * Anything else records amicus's own file: every fresh engine start opens it, and a caller whose server
 * handle does not carry the field (`undefined`) still started its engine through startServer's default.
 * @param {string|null|undefined} engineDb the server handle's `engineDb`
 * @returns {string|undefined} the value to write, or undefined to write no key
 */
function engineDbRecord(engineDb) {
  return engineDb === null ? undefined : ENGINE_DB_NAME;
}

/**
 * Engine start errors that are about the database file itself (SQLite's own wording, as the engine relays it). An
 * unusable file made the measured engine exit with "file is not a database"; a missing folder, "unable to open
 * database file". Anything else (a missing engine program, a config the engine rejects, a busy port) is not about the
 * file, and gets no database explanation (council PR 365 round 2, B1/C3/D1).
 */
const DATABASE_START_ERROR = /file is not a database|unable to open database file|database disk image is malformed|no such (?:column|table)|SQLITE_(?:CORRUPT|NOTADB|CANTOPEN)/i;

/**
 * An interactive resume of a session made before isolation starts its engine on the shared file. When the engine
 * fails to start because of that file (OpenCode 2, for one, converts it in place into a form a 1.x engine may not
 * read), the engine session inside it is out of reach, but Amicus's own files still hold the conversation (council PR
 * 365 C2). This adds that to the start error and names the two commands that work from those files. Anything else,
 * including every start failure that is not about the database file, is returned unchanged.
 * @param {string|null|undefined} engineDb the engineDb the resume started with (null: the shared file)
 * @param {object|null|undefined} result runInteractive's result
 * @param {string} taskId
 * @returns {object|null|undefined} result, with `error` extended when it applies
 */
function explainSharedFileResumeFailure(engineDb, result, taskId) {
  if (engineDb !== null || !result || typeof result.error !== 'string'
    || !result.error.startsWith('Failed to start server') || !DATABASE_START_ERROR.test(result.error)) {
    return result;
  }
  return {
    ...result,
    error: `${result.error} — this session was made before Amicus kept its own engine database, so its engine session `
      + 'is in the database file it was made in (the shared opencode.db, or the file your OPENCODE_DB names), and the '
      + 'engine failed on that file. '
      + `\`amicus continue ${taskId} --prompt "<your next message>"\` (a new session) or \`amicus resume ${taskId} --no-ui\` `
      + "work from Amicus's own copy of the conversation.",
  };
}

// Order matters only to docs/architecture-map.md, which lists a module's first five exports.
module.exports = {
  ENGINE_DB_NAME, withEngineDb, engineDbRecord, engineDbForResume, normalizeEngineDb, ENGINE_DB_ENV,
  explainSharedFileResumeFailure,
};
