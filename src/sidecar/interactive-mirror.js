// src/sidecar/interactive-mirror.js
'use strict';

const path = require('path');
const { createMirrorState, mirrorMessages, mirrorUsageOnly, logMessage } = require('./conversation-mirror');
const { writeProgress } = require('./progress');
const { parseConversation } = require('./session-conversation');
const { sumPerMessageUsage } = require('../utils/pricing');
const { logger } = require('../utils/logger');

// Cap on the final flush poll during stop() so a wedged server cannot hang teardown.
const STOP_FLUSH_TIMEOUT_MS = 3000;
// Cap on reading a resumed session's earlier messages, so a wedged server cannot hold the window back.
const READ_EXISTING_TIMEOUT_MS = 10000;

/**
 * The lines a run that was cut off never wrote to conversation.jsonl: those of the messages after the last one the log
 * holds. The log has no message ids, so an answer is recognised by its text, in order, and a tool call by its id.
 * A log that holds answers but none of these gives nothing: that never logs a whole conversation twice. An answer that
 * is missing before the last logged one stays missing, for the same reason.
 * @param {Array} messages what the engine session holds
 * @param {string} jsonl the log
 * @param {{now?: () => string}} [opts]
 * @returns {Array<object>}
 */
function unloggedLines(messages, jsonl, opts) {
  const lines = parseConversation(jsonl);
  const logged = lines.filter((m) => m.role === 'assistant');
  const text = logged.filter((m) => !m.toolCall && typeof m.content === 'string').map((m) => m.content).join('');
  const toolIds = new Set(logged.filter((m) => m.toolCall).map((m) => m.toolCall.id));
  const state = createMirrorState();
  lines.forEach((m) => { if (m.type === 'tool_result') { state.settledToolCallIds.add(m.toolUseId); } }); // their outcome is logged
  let at = 0; // how far into the logged text the messages so far reach
  let last = -1; // the last message the log holds something of
  messages.forEach((m, i) => {
    if (!m || !m.info || m.info.role !== 'assistant') { return; }
    (m.parts || []).forEach((part, j) => {
      if (part.type === 'text' && part.text) {
        const found = text.indexOf(part.text, at);
        const rest = text.slice(at);
        const length = found >= 0 ? part.text.length : (rest && part.text.startsWith(rest) ? rest.length : 0); // or cut off part-way
        if (!length) { return; }
        at = Math.max(found, at) + length;
        state.seenTextParts.set(part.id || `${m.info.id}:${part.type}:${j}`, length);
        last = i;
      } else if (part.id && toolIds.has(part.id)) {
        state.seenToolCallIds.add(part.id);
        last = i;
      }
    });
  });
  if (last < 0 && logged.length > 0) { return []; }
  if (text) { state.output = ' '; } // text was logged: a message's reasoning is not its answer (mirrorMessages promotes it otherwise)
  return mirrorMessages(messages.slice(Math.max(last, 0)), state, opts).appendLines;
}

/**
 * Poll the OpenCode session and mirror it to conversation.jsonl + progress.json
 * live, exactly like headless. Best-effort and non-blocking — a poll/write error
 * never throws into the GUI session.
 *
 * @param {object} opts
 * @param {() => Promise<Array>} opts.getMessages
 * @param {string} opts.sessionDir
 * @param {number} [opts.intervalMs=2000]
 * @param {() => void} [opts.onActivity]
 * @param {() => string} [opts.now]
 * @param {number} [opts.stopFlushTimeoutMs=3000] - cap on the final flush poll in stop()
 * @param {boolean} [opts.skipExisting] - a resume: the messages the session already holds were logged live
 *   by the run that made them, so they are not logged again (what a cut-off run did not get to is: unloggedLines). Whether their COST was recorded is another
 *   matter (`earlierSpend`). Await `ready` before anything new can be asked in the session.
 * @param {'uncounted'|'live'|'interrupted'|'counted'} [opts.earlierSpend] - sidecar/reopen-spend.js :: earlierSpend.
 *   'uncounted': no run recorded those messages' cost, so it is counted here, once. 'live': the run that made
 *   them may still be going and records them itself: left out, and said so. 'interrupted': some of it
 *   was recorded and some not, and the two cannot be told apart: left out, and said so. Otherwise: left out.
 * @param {number} [opts.readExistingTimeoutMs=10000] - cap on that first read
 * @returns {{ ready: Promise<void>, stop: () => Promise<{usage: object|null}> }}
 */
function startInteractiveMirror({ getMessages, sessionDir, intervalMs = 2000, onActivity, now, stopFlushTimeoutMs = STOP_FLUSH_TIMEOUT_MS,
  skipExisting = false, earlierSpend, readExistingTimeoutMs = READ_EXISTING_TIMEOUT_MS }) {
  const state = createMirrorState();
  const existing = new Set(); // ids of the messages the session held before this run
  const openedAt = Date.now(); // before the window opens: every message made earlier is an earlier run's
  let existingRead = !skipExisting;
  const conversationPath = path.join(sessionDir, 'conversation.jsonl');
  let timer = null;
  let stopped = false;
  let nothingNew = false; // the last read worked and held no message but the earlier runs'
  // An answer belongs to the run that asked: one still going adds answers to its own question after the window opened.
  const isEarlier = (m) => !!(m && m.info && (existing.has(m.info.id) || existing.has(m.info.parentID)));

  /** Set the earlier runs' messages apart, once: by the read before the window opens or, when that failed, by a later one. */
  function takeExisting(messages) {
    existingRead = true;
    messages.forEach(m => { if (m && m.info) { existing.add(m.info.id); } });
    if (earlierSpend === 'uncounted') { mirrorUsageOnly(messages, state); }
    if (earlierSpend === 'live') {
      process.stderr.write('Notice: the run that started this session may be still going. What it spends is left out of this resume, because that run records it when it ends.\n');
    } else { // one still going logs its own
      try {
        const jsonl = require('../utils/run-file-read').readSessionFileIfPresent(conversationPath) || '';
        unloggedLines(messages, jsonl, { now }).forEach(line => logMessage(conversationPath, line));
      } catch (err) { logger.warn('Earlier messages missing from the log were not added', { sessionDir, error: err.message }); }
    }
    if (earlierSpend === 'interrupted') {
      process.stderr.write('Notice: the last run of this session was cut off before it recorded its cost. That cost is not in the spend totals: it cannot be told apart from what was already counted.\n');
    }
  }

  async function readExisting() {
    let deadline;
    try {
      const messages = await Promise.race([getMessages(), new Promise((_resolve, reject) => {
        deadline = setTimeout(() => reject(new Error(`no answer in ${readExistingTimeoutMs} ms`)), readExistingTimeoutMs);
      })]);
      // An error response and a session that really is empty both read as an empty list, so the notice is true for both.
      if (!messages.length) { throw new Error('the engine returned no messages'); }
      takeExisting(messages);
    } catch (err) {
      logger.warn('The resumed session\'s earlier messages are not available', { sessionDir, error: err.message });
      // stderr too: logger.warn is dropped at the default log level.
      process.stderr.write(`Notice: this session's earlier messages are not available (${err.message}). The resume goes on, and amicus reads them again while the window is open.\n`);
    } finally {
      clearTimeout(deadline);
    }
  }

  async function pollOnce() {
    nothingNew = false;
    try {
      const messages = await getMessages();
      if (!existingRead && messages.length > 0) { takeExisting(messages.filter(m => m && m.info && m.info.time && m.info.time.created < openedAt)); }
      const fresh = existing.size > 0 ? messages.filter(m => !isEarlier(m)) : messages;
      nothingNew = messages.length > 0 && fresh.length === 0; // an error response reads as an empty list
      const mr = mirrorMessages(fresh, state, { now });
      mr.appendLines.forEach(line => logMessage(conversationPath, line));
      mr.progressUpdates.forEach(p => writeProgress(sessionDir, p.stage, p.extra));
      if (mr.appendLines.length > 0 && onActivity) { onActivity(); }
    } catch (err) {
      logger.debug('Interactive mirror poll failed (best-effort)', { error: err.message });
    }
  }

  const schedule = () => {
    if (stopped) { return; }
    timer = setTimeout(tick, intervalMs);
    if (timer.unref) { timer.unref(); }
  };
  async function tick() {
    if (stopped) { return; }
    await pollOnce();
    schedule();
  }
  const ready = skipExisting ? readExisting().then(schedule) : Promise.resolve();
  if (!skipExisting) { schedule(); }

  return {
    ready,
    async stop() {
      stopped = true;
      if (timer) { clearTimeout(timer); timer = null; }
      // Final flush, but never let a wedged server hang teardown: race the poll
      // against a short timeout so stop() always resolves promptly.
      await Promise.race([
        pollOnce(),
        new Promise(resolve => {
          const t = setTimeout(resolve, stopFlushTimeoutMs);
          if (t.unref) { t.unref(); }
        }),
      ]);
      try { writeProgress(sessionDir, 'complete'); } catch { /* best-effort */ }
      let usage = null;
      // A resumed window in which nothing was asked spent nothing: no usage, so no "cost unknown" ledger row.
      // Only the final read can say so; when it failed, or a question has no answer yet, the cost stays unknown.
      const nothingToRecord = nothingNew && earlierSpend !== 'uncounted';
      try { usage = nothingToRecord ? null : sumPerMessageUsage(state.usageByMsg); } catch { /* best-effort */ }
      return { usage };
    },
  };
}

module.exports = { startInteractiveMirror, unloggedLines };
