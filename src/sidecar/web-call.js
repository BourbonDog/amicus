/**
 * @module sidecar/web-call
 * What the conversation mirror records when a tool call ends (issue 379): its outcome, kept on the call, and for a
 * web call one line for conversation.jsonl. The engine sends no result part, so without that line the log never says
 * how a fetch went. Addresses only, never page text.
 */
'use strict';

const { callOutcome } = require('../utils/leg-sources');
const { logger } = require('../utils/logger');
const { toolPartInput, toolPartName } = require('./tool-part');

/** The words of one web call's log line. */
function outcomeText(name, outcome) {
  const failed = outcome.status === 'failed';
  if (name === 'websearch') { return failed ? 'failed' : 'results received'; }
  if (failed) { return outcome.code ? `could not be opened (${outcome.code})` : 'could not be opened'; }
  const length = outcome.truncated ? 'long page, cut short'
    : outcome.chars !== undefined && `${outcome.chars.toLocaleString('en-US')} ${outcome.chars === 1 ? 'character' : 'characters'}`;
  return ['opened', length, outcome.type].filter(Boolean).join(', ');
}

/**
 * Note how a finished tool call ended, once per call. Call it before the id joins `state.settledToolCallIds`.
 * @param {object} part a tool part whose status is terminal
 * @param {object} state from conversation-mirror.js :: createMirrorState (the call in `toolCalls` gets `outcome`)
 * @param {() => string} now
 * @returns {?object} the line to append to conversation.jsonl: for `webfetch` and `websearch` only
 */
function settleToolCall(part, state, now) {
  // Named mutant "WEBCALLEVERYPOLL": drop this line; reddens tests/sidecar/web-call.test.js "a call is settled once, however often it is polled".
  if (state.settledToolCallIds.has(part.id)) { return null; }
  // The record is optional, the poll is not. Named mutant "WEBCALLTHROWS": call it outside the try; reddens tests/sidecar/web-call.test.js "an outcome that cannot be read costs the record, not the poll".
  let outcome;
  try { outcome = callOutcome(part); } catch (err) {
    // The error's name only: its message can quote the page. Named mutant "WEBCALLSILENT": drop the warning; reddens tests/sidecar/web-call.test.js "an outcome that cannot be read is logged once, with no address and no page text".
    logger.warn('The result of a tool call could not be read, so it is missing from the sources record', { tool: toolPartName(part), error: err?.name });
    return null;
  }
  if (!outcome) { return null; }
  const call = state.toolCalls.find(c => c.id === part.id); // none when the cap dropped it, or an earlier run logged it
  if (call) {
    call.outcome = outcome;
    // The input seen first may be empty. Named mutant "WEBCALLSTALEINPUT": drop this line; reddens tests/sidecar/web-call.test.js "the input is the finished one".
    call.input = toolPartInput(part) ?? call.input;
  }
  const name = toolPartName(part);
  if (name !== 'webfetch' && name !== 'websearch') { return null; }
  return {
    role: 'tool', type: 'tool_result', toolUseId: part.id, isError: outcome.status === 'failed',
    content: `${[name, outcome.url].filter(Boolean).join(' ')}: ${outcomeText(name, outcome)}`, timestamp: now(),
  };
}

module.exports = { settleToolCall };
