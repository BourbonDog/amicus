// src/mcp-agent-doc.js
'use strict';

/**
 * @module mcp-agent-doc
 * The ONE pass an MCP result gets at the boundary, for a call the MCP dispatch marks agent-facing
 * (`mcp-agent-text.js :: AGENT_FACING`, threaded to the handler by `mcp-server.js ::
 * startMcpServer`). The handlers are shared: `amicus status`, `amicus watch` and the Council
 * Workspace call the same ones without the option and see their documents as before.
 * - agentDoc: a JSON document just before it is serialised. Every string value, and every key,
 *   goes through `mcp-agent-text.js :: agentText`; numbers, booleans and null are kept; a field
 *   with a fixed vocabulary (VOCAB) whose value is not in it becomes a placeholder.
 * - agentLine: the one way a text result writes "label value" from a value read off disk.
 * - shownStatus: a status echoed inside a sentence, from the status vocabulary only.
 */

const { agentText } = require('./mcp-agent-text');

/** Every run, leg, stage and wave status the code writes (result-schema.js, live-doc.js, the council stages). */
const STATUSES = Object.freeze(['running', 'complete', 'completed', 'error', 'crashed', 'aborted', 'timeout',
  'timed-out', 'idle-timeout', 'partial', 'unknown', 'refused', 'skipped', 'pending', 'queued', 'failed']);

/** The fields whose value is one of a fixed list (sidecar/progress-fields.js :: COARSE_STAGES for `phase`). */
const VOCAB = Object.freeze({
  status: new Set(STATUSES),
  mode: new Set(['headless', 'interactive']),
  phase: new Set(['starting', 'generating', 'folding', 'terminal']),
});

/** A document is never this deep; a deeper value becomes null instead of recursing. */
const MAX_DEPTH = 32;

/**
 * @param {string} key a VOCAB key
 * @param {unknown} value
 * @returns {unknown} the value when it is in the key's vocabulary (or null/undefined), else a placeholder
 */
function shownVocab(key, value) {
  if (value === null || value === undefined) { return value; }
  return typeof value === 'string' && VOCAB[key].has(value) ? value : `(a ${key} that cannot be shown)`;
}

/**
 * A copy of a JSON document with every string through agentText (keys included) and each VOCAB
 * field checked against its list. The input is not changed.
 * @param {unknown} doc
 * @param {number} [depth]
 * @returns {unknown}
 */
function agentDoc(doc, depth = 0) {
  if (typeof doc === 'string') { return agentText(doc); }
  if (!doc || typeof doc !== 'object') { return doc; }
  if (depth >= MAX_DEPTH) { return null; }
  if (Array.isArray(doc)) { return doc.map((v) => agentDoc(v, depth + 1)); }
  const out = {};
  for (const [k, v] of Object.entries(doc)) {
    const key = agentText(k);
    const value = Object.prototype.hasOwnProperty.call(VOCAB, key) ? shownVocab(key, v) : agentDoc(v, depth + 1);
    // defineProperty, not assignment: a key spelled `__proto__` stays an ordinary own property.
    Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

/**
 * `<label> <value>`, the value through agentText: every text result line that shows a value read
 * off disk (a model, a reason, an error message) is built here, never by hand.
 * @param {string} label code-defined, e.g. `**Model:**`
 * @param {unknown} value
 * @returns {string}
 */
function agentLine(label, value) {
  return `${label} ${agentText(value)}`;
}

/**
 * A status echoed in a sentence ("is not running (status: …)"): the value when it is in the
 * status vocabulary, else `(a status that cannot be shown)`.
 * @param {unknown} value
 * @returns {string}
 */
function shownStatus(value) {
  return String(shownVocab('status', value === null || value === undefined ? '' : value));
}

/**
 * agentDoc when `opts` marks the call agent-facing, else the document unchanged.
 * @param {unknown} doc
 * @param {object} [opts] a handler's option argument
 * @returns {unknown}
 */
function forCaller(doc, opts) {
  return opts && opts.agentFacing === true ? agentDoc(doc) : doc;
}

module.exports = { agentDoc, agentLine, shownStatus, shownVocab, forCaller, VOCAB, STATUSES };
