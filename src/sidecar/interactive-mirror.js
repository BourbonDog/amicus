// src/sidecar/interactive-mirror.js
'use strict';

const path = require('path');
const { createMirrorState, mirrorMessages, logMessage } = require('./conversation-mirror');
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
 * @param {boolean} [opts.skipExisting] - a resume: the messages the session already holds were logged
 *   and counted by the run that made them, so they are left out here. Await `ready` before anything new
 *   can be asked in the session.
 * @param {number} [opts.readExistingTimeoutMs=10000] - cap on that first read
 * @returns {{ ready: Promise<void>, stop: () => Promise<{usage: object|null}> }}
 */
function startInteractiveMirror({ getMessages, sessionDir, intervalMs = 2000, onActivity, now, stopFlushTimeoutMs = STOP_FLUSH_TIMEOUT_MS,
  skipExisting = false, readExistingTimeoutMs = READ_EXISTING_TIMEOUT_MS }) {
  const state = createMirrorState();
  const existing = new Set(); // message ids an earlier run already recorded
  const conversationPath = path.join(sessionDir, 'conversation.jsonl');
  let timer = null;
  let stopped = false;
  let lastReadOk = false;

  async function readExisting() {
    let deadline;
    try {
      const messages = await Promise.race([getMessages(), new Promise((_resolve, reject) => {
        deadline = setTimeout(() => reject(new Error(`no answer in ${readExistingTimeoutMs} ms`)), readExistingTimeoutMs);
      })]);
      // A session being resumed holds at least its first prompt; an error response reads as an empty list.
      if (!messages.length) { throw new Error('the engine returned no messages'); }
      messages.forEach(m => { if (m && m.info) { existing.add(m.info.id); } });
    } catch (err) {
      logger.warn('Could not read the resumed session\'s earlier messages', { sessionDir, error: err.message });
      // stderr too: logger.warn is dropped at the default log level.
      process.stderr.write(`Notice: could not read this session's earlier messages (${err.message}). The resume goes on, but they may be logged and their cost counted again.\n`);
    } finally {
      clearTimeout(deadline);
    }
  }

  async function pollOnce() {
    lastReadOk = false;
    try {
      const messages = await getMessages();
      lastReadOk = messages.length > 0; // an error response reads as an empty list
      const fresh = existing.size > 0 ? messages.filter(m => !(m && m.info && existing.has(m.info.id))) : messages;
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
      // Only the final read can say so; when it failed, the cost stays unknown.
      const nothingAsked = existing.size > 0 && lastReadOk && state.usageByMsg.size === 0;
      try { usage = nothingAsked ? null : sumPerMessageUsage(state.usageByMsg); } catch { /* best-effort */ }
      return { usage };
    },
  };
}

module.exports = { startInteractiveMirror };
