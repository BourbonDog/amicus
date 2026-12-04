// src/mcp-agent-text.js
'use strict';

/**
 * @module mcp-agent-text
 * Text that reaches an agent in an MCP result but came from a file or a provider: a run's
 * `reason`, a leg's `lateError`, a refused id's message. One pass, the house one, and in this
 * order: `utils/redact-provider-error.js :: redactProviderError` FIRST (a cap that cut a key in
 * half would leave a fragment the redactor no longer sees), then `utils/text-sanitize.js ::
 * collapseExcerpt` (one line; no ANSI, bidi or control characters; capped), then every `<`
 * entity-escaped as `&lt;` (the escape `utils/untrusted-fence.js` uses), so the value can open or
 * close no markup in the agent's context. A JSON field gets this pass; prose an MCP result
 * returns gets `untrusted-fence.js :: fenceSidecarOutput` instead.
 */

const { redactProviderError } = require('./utils/redact-provider-error');
const { collapseExcerpt } = require('./utils/text-sanitize');
const { isLateError } = require('./utils/late-error');

/** The cap: the 800 a `lateError` is already stored at (utils/late-error.js :: LATE_ERROR_MAX_CHARS). */
const MAX_AGENT_TEXT_CHARS = 800;

/**
 * @param {*} value
 * @returns {string}
 */
function agentText(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return collapseExcerpt(redactProviderError(text), MAX_AGENT_TEXT_CHARS).replace(/<(?!redacted>)/g, '&lt;');
}

/**
 * `{ lateError }` for a record that carries one (agentText applied), else `{}`.
 * @param {object|null|undefined} record a session's or leg's metadata
 * @returns {{lateError?: string}}
 */
function lateErrorField(record) {
  return record && isLateError(record.lateError) ? { lateError: agentText(record.lateError) } : {};
}

/** What `amicus_read` mode `metadata` says for a metadata.json that is not a JSON object: nothing of the file. */
const METADATA_NOT_OBJECT = "The session's metadata file could not be read as a JSON object.";

/**
 * metadata.json as `amicus_read` mode `metadata` returns it: METADATA_NOT_OBJECT when the text does
 * not parse as a plain JSON object (never the text itself); else the file's own text when its
 * `reason` and `lateError` need no change, or the record re-serialized with those two fields
 * through agentText.
 * @param {string} text the file's text
 * @returns {string}
 */
function agentMetadataText(text) {
  let meta;
  try { meta = JSON.parse(text); } catch { return METADATA_NOT_OBJECT; }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) { return METADATA_NOT_OBJECT; }
  let changed = false;
  for (const key of ['reason', 'lateError']) {
    const v = meta[key];
    if (v === null || v === undefined) { continue; }
    // A non-string value (an object a writer put there) becomes its one sanitized line too.
    const safe = agentText(typeof v === 'string' ? v : JSON.stringify(v));
    if (safe !== v) { meta[key] = safe; changed = true; }
  }
  return changed ? JSON.stringify(meta, null, 2) : text;
}

/**
 * A council reason: agentText, except that a reason agentText would change only by joining runs of
 * spaces comes back as it is. The council payload is also what `amicus status` prints, and
 * council/run-text.js promises that an ordinary value reaches it byte for byte.
 * @param {*} value
 * @returns {*}
 */
function councilReasonText(value) {
  const safe = agentText(value);
  return typeof value === 'string' && safe === value.replace(/ {2,}/g, ' ').trim() ? value : safe;
}

/**
 * A council run's amicus_status payload (mcp-council-awareness.js :: buildCouncilStatusPayload,
 * already through council/run-text.js :: sanitizeRunText) with its `reason` and each leg row's
 * `reason` through councilReasonText and each leg row's `taskId` through shownId, so no markup,
 * control character or key reaches an agent there either. `null` stays `null`; the caller's
 * object is not changed.
 * @param {object|null} payload
 * @returns {object|null}
 */
function councilStatusText(payload) {
  if (!payload || typeof payload !== 'object') { return payload; }
  const out = { ...payload };
  if (out.reason !== undefined && out.reason !== null) { out.reason = councilReasonText(out.reason); }
  if (Array.isArray(out.legs)) {
    out.legs = out.legs.map((l) => {
      if (!l || typeof l !== 'object') { return l; }
      const row = { ...l };
      if (row.taskId !== undefined) { row.taskId = shownId(row.taskId); } // a refused leg row carries the id from the file
      if (row.reason !== undefined && row.reason !== null) { row.reason = councilReasonText(row.reason); }
      return row;
    });
  }
  return out;
}

/**
 * The notes amicus_read's summary mode puts after the model header, inside its fence: the
 * reasoning-only note (#257, `council/promoted.js :: reasoningOnlyAnswerNote`) and the late-error
 * note (N-01, `utils/late-error.js :: lateErrorNote`), the same lines and order a solo run prints
 * on stderr (sidecar/session-utils.js :: soloNotes). The stored rider is read off disk, so it goes
 * through agentText before the note quotes it: inside the fence too it is one line with no markup.
 * None for a run whose status is 'error'.
 * @param {object|null|undefined} meta the session's metadata
 * @returns {string} '' or the notes, one per line, followed by a blank line
 */
function readNotesBlock(meta) {
  if (!meta || typeof meta !== 'object' || meta.status === 'error') { return ''; }
  const { promotedFacts, reasoningOnlyAnswerNote } = require('./council/promoted');
  const { lateErrorNote } = require('./utils/late-error');
  const late = isLateError(meta.lateError) ? agentText(meta.lateError) : null;
  const notes = [reasoningOnlyAnswerNote(promotedFacts(meta)), lateErrorNote(late)].filter(Boolean);
  return notes.length ? `${notes.join('\n')}\n\n` : '';
}

/** How an id read from a file is named when it does not meet the task-id pattern: no byte of it is shown. */
const ID_NOT_SHOWN = '(an id that cannot be shown)';

/**
 * An id read from a file (a wave's leg list, a council run's sub-wave or leg list) as an agent may
 * see it: the id itself when it is a string that meets the task-id pattern (utils/validators.js :: validateTaskId,
 * the rule council/outside-run-hint.js applies to the ids its hint names), else ID_NOT_SHOWN.
 * @param {unknown} id
 * @returns {string}
 */
function shownId(id) {
  return typeof id === 'string' && require('./utils/validators').validateTaskId(id).valid ? id : ID_NOT_SHOWN;
}

/**
 * `{ refused }` for an abort that skipped ids, else `{}`: each `{ id, why }` becomes one line
 * `<id>: <why>`, the id through shownId and the why through agentText (the CLI prints the same
 * pairs as `Skipped, not written: …`).
 * @param {unknown} list `[{ id, why }]`
 * @returns {{refused?: string[]}}
 */
function refusedField(list) {
  return Array.isArray(list) && list.length
    ? { refused: list.map((r) => `${shownId(r && r.id)}: ${agentText(r && r.why)}`) } : {};
}

/** The option the MCP dispatch passes to a handler it calls for an agent (mcp-server.js :: startMcpServer). */
const AGENT_FACING = Object.freeze({ agentFacing: true });

module.exports = {
  agentText, lateErrorField, agentMetadataText, councilStatusText, readNotesBlock, shownId, refusedField,
  MAX_AGENT_TEXT_CHARS, ID_NOT_SHOWN, METADATA_NOT_OBJECT, AGENT_FACING,
};
