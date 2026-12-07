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
    const phase = !caseId ? 'other' : (results.length ? 'result' : 'call');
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

module.exports = { MARK_RE, contentText, caseOf, toolResults, offeredTools, scriptedResponder };
