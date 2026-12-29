/**
 * Arbitrary-env-var writes to the amicus .env (local-provider bearers, v4.2 §4.6).
 * Split out of api-key-store.js to keep that file under the 300-line gate (B2/D3).
 * The upsertEnvLine/deleteEnvLine merge helpers here are the SINGLE copy of the
 * .env line-merge logic: saveApiKey/removeApiKey in api-key-store.js call them too
 * (deduped, not copy-pasted). getEnvPath is required LAZILY inside each writer so
 * api-key-store.js can re-export from here without a load-time require cycle.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { writeFileAtomicFollowingLinks } = require('./atomic-write');
// Issue 212's test-run write guard. upsertEnvLine/deleteEnvLine below are the
// chokepoint every .env writer funnels through, so the assertion belongs on
// them (council review of PR 262, A2/D4). Its own module because these two files
// are both near the 300-line gate; it requires only fs/os/path, so no cycle.
const { isTestWriteToRealKeyStore, assertNotTestWriteToRealKeyStore } = require('./env-write-guard');

/** Env-var names are UPPER_SNAKE, leading letter (mirrors POSIX + saveApiKey inputs). */
const ENV_VAR_RE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Is this secret empty once trimmed? Council review of PR 262 (C1/D1/B4).
 *
 * Persisting one is never a save — upsertEnvLine rewrites the stored
 * `<ENVVAR>=<real key>` line with a blank value and returns success, so a
 * whitespace-only key WIPES a working credential silently. The CLI had the same
 * hole (`if (!keyArg)` lets `'   '` through, and validateApiKey trims before
 * probing, so it resolves to `{valid:false, status:null}` — not a 401, so not a
 * refusal). Both entry points are fixed by refusing here.
 *
 * Coerces rather than type-checking: a non-string value was accepted before
 * (upsertEnvLine does `String(value)`), and narrowing that is a separate change.
 * null/undefined are blank; `String(undefined)` is NOT — that is the trap this
 * avoids.
 * @param {*} value
 * @returns {boolean}
 */
function isBlankSecret(value) {
  if (value === null || value === undefined) { return true; }
  return String(value).trim() === '';
}

/**
 * A key for display: the first 8 characters, then bullets. Never the full value: the last 4 are always hidden.
 * Named mutant "SHORTSHOWN": `const shown = 8`; reddens tests/env-raw-store-mask-key.test.js.
 * @param {string} key
 * @returns {string}
 */
function maskKey(key) {
  const shown = Math.max(0, Math.min(8, key.length - 4));
  return key.slice(0, shown) + '•'.repeat(Math.min(key.length - shown, 12));
}

/** A failed .env read or write, in words: which file, why, and what to do next. */
function storeError(action, envPath, err) {
  const wrapped = new Error(`Could not ${action} ${envPath} (${err.code || err.message}), so nothing was changed. ` +
    'Close any program that is using the file, check its permissions, then try again.');
  wrapped.code = err.code;
  return wrapped;
}

/**
 * The file's lines, or null when there is no file. Any other failure THROWS: writing on top of a file that
 * could not be read would erase every key in it.
 */
function readEnvLines(envPath) {
  try {
    return fs.readFileSync(envPath, 'utf-8').split('\n');
  } catch (err) {
    if (err.code === 'ENOENT') { return null; }
    throw storeError('read', envPath, err);
  }
}

/** Atomic, link-following, 0600 (also tightens an existing wider file: the rename replaces it). */
function writeEnvFile(envPath, content) {
  try {
    writeFileAtomicFollowingLinks(envPath, content, { mode: 0o600 });
  } catch (err) {
    throw storeError('write', envPath, err);
  }
}

/**
 * Upsert `envVar=value` into the .env at envPath: preserve comments/other lines,
 * dedup by REPLACING the first `<envVar>=` line and dropping later ones (the reader
 * keeps the LAST), strip trailing blank lines before an append, write 0600 with a trailing newline.
 * @param {string} envPath
 * @param {string} envVar
 * @param {string} value
 * @param {object} [deps] see isTestWriteToRealKeyStore (issue 212 guard)
 */
function upsertEnvLine(envPath, envVar, value, deps) {
  assertNotTestWriteToRealKeyStore(envPath, deps);
  // Strip CR/LF: a newline in the value corrupts the line-based .env (splits it,
  // or bakes a trailing CR into the persisted/served token). Bearer/API-key schemes
  // never contain newlines, so stripping cannot damage a legitimate token.
  const clean = String(value).replace(/[\r\n]/g, '');
  fs.mkdirSync(path.dirname(envPath), { recursive: true, mode: 0o700 });

  let lines = readEnvLines(envPath) || [];
  const isThisKey = (line) => line.trim().startsWith(envVar + '=');
  const first = lines.findIndex(isThisKey);
  if (first === -1) {
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
      lines.pop();
    }
    lines.push(`${envVar}=${clean}`);
  } else {
    lines[first] = `${envVar}=${clean}`;
    lines = lines.filter((line, i) => i === first || !isThisKey(line));
  }

  writeEnvFile(envPath, lines.join('\n').replace(/\n*$/, '\n'));
  return clean;
}

/**
 * Remove any `envVar=` line from the .env at envPath: preserves the other lines,
 * strips trailing blanks, writes 0600 with a trailing newline (or an empty file
 * when nothing remains). No-op when the file is absent. THROWS when the file cannot
 * be read or rewritten, so no caller can report a delete that did not happen.
 * @param {string} envPath
 * @param {string} envVar
 * @param {object} [deps] see isTestWriteToRealKeyStore (issue 212 guard)
 */
function deleteEnvLine(envPath, envVar, deps) {
  assertNotTestWriteToRealKeyStore(envPath, deps);
  const all = readEnvLines(envPath);
  if (!all) { return; }
  const lines = all.filter((line) => !line.trim().startsWith(envVar + '='));
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  writeEnvFile(envPath, lines.length > 0 ? lines.join('\n') + '\n' : '');
}

/**
 * Write an arbitrary env-var line to the amicus .env (local-provider bearers).
 * Keyed on the env-var NAME directly (no PROVIDER_ENV_MAP), so it can persist
 * `LAB_API_KEY`, `VLLM_LAB_API_KEY`, ... Validates the name and returns
 * `{success:false, error}` for a rejected name or a blank value, so callers can bail before
 * saving a config entry that references it. A .env that cannot be read or written THROWS
 * (storeError), with nothing changed. Mirrors the value into process.env.
 * @param {string} envVar e.g. 'LAB_API_KEY'
 * @param {string} value bearer token
 * @param {object} [deps] see isTestWriteToRealKeyStore (issue 212 guard)
 * @returns {{success: boolean, error?: string}}
 */
function saveRawEnv(envVar, value, deps) {
  if (typeof envVar !== 'string' || !ENV_VAR_RE.test(envVar)) {
    return { success: false, error: `Invalid env var name: ${envVar}` };
  }
  // Council #262 r1 (C1/D1/B4): an empty-after-trim value is a WIPE, not a save
  // — upsertEnvLine would rewrite the stored line with a blank value and report
  // success. Refused at this boundary so every caller is covered at once.
  if (isBlankSecret(value)) {
    return { success: false, error: 'API key is required' };
  }
  const { getEnvPath } = require('./api-key-store'); // lazy: avoids a load-time cycle
  const clean = upsertEnvLine(getEnvPath(), envVar, value, deps);
  process.env[envVar] = clean; // mirror the sanitized on-disk value
  return { success: true };
}

/**
 * Remove an arbitrary env-var line from the amicus .env (local-provider bearers).
 * No auth.json reconciliation — that store is keyed on the 5 static vendors, and a
 * local provider never has an entry there.
 * @param {string} envVar e.g. 'LAB_API_KEY'
 * @param {object} [deps] see isTestWriteToRealKeyStore (issue 212 guard)
 * @returns {{success: boolean}}
 */
function removeRawEnv(envVar, deps) {
  const { getEnvPath } = require('./api-key-store'); // lazy: avoids a load-time cycle
  deleteEnvLine(getEnvPath(), envVar, deps);
  delete process.env[envVar];
  return { success: true };
}

module.exports = {
  saveRawEnv, removeRawEnv, upsertEnvLine, deleteEnvLine,
  isBlankSecret, maskKey, isTestWriteToRealKeyStore, assertNotTestWriteToRealKeyStore,
};
