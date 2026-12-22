// src/sidecar/interactive-mirror.js
'use strict';

const path = require('path');
const { createMirrorState, mirrorMessages, mirrorUsageOnly, logMessage } = require('./conversation-mirror');
const { writeProgress } = require('./progress');
const { sumPerMessageUsage } = require('../utils/pricing');
const { logger } = require('../utils/logger');

// Cap on the final flush poll during stop() so a wedged server cannot hang teardown.
const STOP_FLUSH_TIMEOUT_MS = 3000;
// Cap on reading a resumed session's earlier messages, so a wedged server cannot hold the window back.
const READ_EXISTING_TIMEOUT_MS = 10000;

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
 *   by the run that made them, so they are not logged again. Whether their COST was recorded is another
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
  const conversationPath = path.join(sessionDir, 'conversation.jsonl');
  let timer = null;
  let stopped = false;
  let nothingNew = false; // the last read worked and held no message but the earlier runs'
  // An answer belongs to the run that asked: one still going adds answers to its own question after the window opened.
  const isEarlier = (m) => !!(m && m.info && (existing.has(m.info.id) || existing.has(m.info.parentID)));

  async function readExisting() {
    let deadline;
    try {
      const messages = await Promise.race([getMessages(), new Promise((_resolve, reject) => {
        deadline = setTimeout(() => reject(new Error(`no answer in ${readExistingTimeoutMs} ms`)), readExistingTimeoutMs);
      })]);
      // An error response and a session that really is empty both read as an empty list, so the notice is true for both.
      if (!messages.length) { throw new Error('the engine returned no messages'); }
      messages.forEach(m => { if (m && m.info) { existing.add(m.info.id); } });
      if (earlierSpend === 'uncounted') { mirrorUsageOnly(messages, state); }
      if (earlierSpend === 'live') {
        process.stderr.write('Notice: the run that started this session may be still going. What it spends is left out of this resume, because that run records it when it ends.\n');
      }
      if (earlierSpend === 'interrupted') {
        process.stderr.write('Notice: the last run of this session was cut off before it recorded its cost. That cost is not in the spend totals: it cannot be told apart from what was already counted.\n');
      }
    } catch (err) {
      logger.warn('The resumed session\'s earlier messages are not available', { sessionDir, error: err.message });
      // stderr too: logger.warn is dropped at the default log level. An uncounted cost is counted by the polls, which is right.
      process.stderr.write(`Notice: this session's earlier messages are not available (${err.message}). The resume goes on. If there are any, they may be logged again${earlierSpend === 'uncounted' ? '' : ' and their cost counted again'}.\n`);
    } finally {
      clearTimeout(deadline);
    }
  }

  async function pollOnce() {
    nothingNew = false;
    try {
      const messages = await getMessages();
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

module.exports = { startInteractiveMirror };
