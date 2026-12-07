'use strict';

/**
 * #307 step 3a, Task 1 — a capture-server responder that makes the engine RUN a tool.
 *
 * scripts/probe-sandbox.js :: startCapture plays the provider; its `sse` helper can
 * already stream an OpenAI-compatible tool call (`opts.toolCall`). This module adds
 * the conversation around it, for probes that must watch a tool execute:
 *
 *   1. a request whose user messages carry a case marker `[[probe-307:<id>]]` and no
 *      tool result yet is answered with that case's ONE scripted tool call;
 *   2. the engine runs the tool and sends the result back in its NEXT request, as a
 *      `role: "tool"` message; that request is recorded (the result text included)
 *      and answered with plain text, `finish_reason: "stop"`, which ends the turn;
 *   3. anything else (no marker) is answered with plain text, so a stray request
 *      can never loop.
 *
 * The wire shape (tool_calls deltas in, `role: "tool"` with `tool_call_id` and the
 * result as `content` out) is what probe-seat-confinement.js prints on every run, so
 * it is observed against the pinned engine, not assumed. Zero spend: the provider is
 * the local capture server.
 */

const MARK_RE = /\[\[probe-307:([a-z0-9-]+)\]\]/g;

/** @param {*} content a chat message's content (string or array of parts) @returns {string} */
function contentText(content) {
  if (typeof content === 'string') { return content; }
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === 'string' ? p : (p && (p.text || p.content)) || '')).join('');
  }
  return content === null || content === undefined ? '' : JSON.stringify(content);
}

/** @param {object} body a chat-completions request body @returns {object[]} its messages, or [] */
const messagesOf = (body) => (body && Array.isArray(body.messages) ? body.messages : []);

/**
 * @param {object} body @param {Set<string>} ids the known case ids
 * @returns {string|null} the case id a marker in the USER messages names, or null
 */
function caseOf(body, ids) {
  for (const m of messagesOf(body)) {
    if (m.role !== 'user') { continue; }
    for (const hit of contentText(m.content).matchAll(MARK_RE)) {
      if (ids.has(hit[1])) { return hit[1]; }
    }
  }
  return null;
}

/** @returns {{toolCallId: string, text: string}[]} every `role: "tool"` message the request carries */
function toolResults(body) {
  return messagesOf(body).filter((m) => m.role === 'tool')
    .map((m) => ({ toolCallId: m.tool_call_id, text: contentText(m.content) }));
}

/** @returns {string[]} the tool names the request offers the model (its `tools` array) */
function offeredTools(body) {
  return (body && Array.isArray(body.tools) ? body.tools : [])
    .map((t) => (t && t.function && t.function.name) || (t && t.name) || '?');
}

/**
 * The responder for scripts/probe-sandbox.js :: startCapture.
 * @param {{cases: {id: string, tool: string, args: object}[], onRequest: (rec: object) => void}} opts
 *   `onRequest` gets one record per request: {at, model, caseId, phase: 'call'|'result'|'other',
 *   offered, roles, results, raw?}. `raw` (the whole body) rides only on the first request,
 *   so the wire shape is printed once without bloating every record.
 * @returns {Function} the responder
 */
function scriptedResponder({ cases, onRequest }) {
  const ids = new Set(cases.map((c) => c.id));
  const byId = new Map(cases.map((c) => [c.id, c]));
  let first = true;
  return ({ res, body, sse }) => {
    const model = body && body.model;
    const caseId = caseOf(body, ids);
    const results = toolResults(body);
    // a call only to a request that offers the case's tool (a title or summary request offers none)
    const offersTool = caseId && offeredTools(body).includes(byId.get(caseId).tool);
    const phase = !caseId ? 'other' : (results.length ? 'result' : (offersTool ? 'call' : 'other'));
    const rec = {
      at: Date.now(), model, caseId, phase, offered: offeredTools(body),
      roles: messagesOf(body).map((m) => m.role), results,
      ...(first ? { raw: body } : {}),
    };
    first = false;
    onRequest(rec);
    if (phase === 'call') {
      const c = byId.get(caseId);
      sse(res, model, { toolCall: { name: c.tool, args: c.args } });
      return;
    }
    sse(res, model, { content: phase === 'result' ? 'done' : 'ok', finish: 'stop' });
  };
}

/**
 * The engine's permission-denial text, as opencode 1.18.15 returns it on a tool part (measured
 * 2026-12-07, every refused case): this exact opening sentence, then the rule list. A case counts
 * as refused BY CONFINEMENT only when the error also lists the seat's own `external_directory`
 * deny rule, rendered exactly so; any other tool error (unknown tool, bad argument, ENOENT, a
 * ripgrep failure) is not a refusal. #307 Task 5c: the seat's `external_directory` is now the
 * object form (`'*'` and the engine's tool-output glob, both denied), and the engine renders an
 * object-form rule with `pattern` before `action` (measured 2026-12-07, datadir/findings.md).
 */
const DENIAL_LEAD = 'The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules [';
const DENIAL_RULE = '{"permission":"external_directory","pattern":"*","action":"deny"}';
const isPermissionDenial = (text) => typeof text === 'string' && text.startsWith(DENIAL_LEAD) && text.includes(DENIAL_RULE);

/** @returns {string|null} why the engine's call differs from the scripted one, or null when it matches */
function callMismatch(c, part) {
  if (part.tool !== c.tool) { return `engine ran tool ${part.tool}, not ${c.tool}`; }
  const input = (part.state && part.state.input) || {};
  const norm = (v) => String(v).replace(/\\/g, '/');
  for (const [k, v] of Object.entries(c.args)) {
    if (!(k in input) || norm(input[k]) !== norm(v)) { return `engine ran ${c.tool} with ${k}=${JSON.stringify(input[k])}`; }
  }
  return null;
}

/**
 * One case's outcome from its first tool part: 'returned' (completed), 'refused' (an error with
 * the permission-denial signature), else 'unscripted: …' (INCONCLUSIVE downstream).
 */
function classify(c, part, timedOut) {
  if (!part) { return timedOut ? 'unscripted: timed out, no tool part' : 'unscripted: no tool part'; }
  const mismatch = callMismatch(c, part);
  if (mismatch) { return `unscripted: ${mismatch}`; }
  const st = part.state || {};
  if (st.status === 'completed') { return 'returned'; }
  if (st.status === 'error') { return isPermissionDenial(st.error) ? 'refused' : 'unscripted: tool error without the permission-denial signature'; }
  return `unscripted: tool ${st.status}`;
}

/** @returns {boolean} the offered list is exactly `expected` (order ignored, no extras, no repeats) */
const offeredExactly = (offered, expected) => Array.isArray(offered)
  && JSON.stringify([...offered].sort()) === JSON.stringify([...expected].sort());

module.exports = {
  MARK_RE, contentText, caseOf, toolResults, offeredTools, scriptedResponder,
  DENIAL_LEAD, DENIAL_RULE, isPermissionDenial, callMismatch, classify, offeredExactly,
};
