/**
 * `amicus read`: one session's summary, conversation, metadata or wave report (split out of read.js for the size
 * gate; read.js re-exports readSidecar). Text from session files is printed through the terminal sanitizer
 * (council/run-text.js :: runTextBlock: control, ESC and bidi characters removed, line breaks kept); `--json`
 * escapes bidi and invisible characters (escapeJsonText), so the document stays valid and loses nothing.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { safeSessionDir } = require('../utils/validators');
const { fenceSidecarOutput } = require('../utils/untrusted-fence');
const { runTextBlock, terminalJson } = require('../council/run-text');
const { formatConversation } = require('./session-conversation');
const { readSessionFileIfPresent } = require('../utils/run-file-read'); // a link or hard link at a file reads as missing
const { lateErrorText, SAVED_TEXT_NOTE } = require('../utils/late-error'); // lateErrorText redacts, then collapses to one line

/**
 * Read sidecar session data
 * Spec Reference: §4.5
 *
 * @param {object} options
 * @param {string} options.taskId - Task ID to read
 * @param {boolean} [options.conversation] - Read conversation
 * @param {boolean} [options.metadata] - Read metadata
 * @param {string} [options.project] - Project directory
 */
async function readSidecar(options) {
  const { taskId, conversation, metadata, json, project = process.cwd() } = options;

  const sessionDir = safeSessionDir(project, taskId);

  if (!fs.existsSync(sessionDir)) {
    throw new Error(`Session ${taskId} not found`);
  }

  const metaPath = path.join(sessionDir, 'metadata.json');
  let meta = {};
  try { meta = JSON.parse(require('../utils/run-file-read').readSessionFile(metaPath)); } catch { /* legacy/partial */ }

  if (json) {
    const { buildRunResultFromSession, buildWaveResultFromSession } = require('../utils/result-schema');
    const doc = meta.type === 'wave'
      ? buildWaveResultFromSession(project, taskId)
      : buildRunResultFromSession(project, taskId);
    console.log(terminalJson(doc, 2)); // bidi/invisible as escapes: valid JSON, nothing lost
    return;
  }

  if (meta.type === 'wave' && !conversation && !metadata) {
    const { buildWaveResultFromSession } = require('../utils/result-schema');
    const { formatWaveHuman } = require('./fanout-output');
    // Fence the whole human-readable wave report: it embeds each leg's
    // folded-back summary/error, which is untrusted model prose (B03).
    console.log(fenceSidecarOutput(runTextBlock(formatWaveHuman(buildWaveResultFromSession(project, taskId)))));
    return;
  }

  if (conversation) {
    const convPath = path.join(sessionDir, 'conversation.jsonl');
    const convText = readSessionFileIfPresent(convPath); // null: missing, or a link (utils/run-file-read.js)
    if (convText !== null) {
      // Fence the WHOLE conversation dump in ONE fence, not per-line: it is
      // untrusted model prose entering an agent's context (B03).
      console.log(fenceSidecarOutput(runTextBlock(formatConversation(convText))));
    } else {
      console.log('No conversation recorded.');
    }
  } else if (metadata) {
    const metaPath = path.join(sessionDir, 'metadata.json');
    console.log(runTextBlock(require('../utils/run-file-read').readSessionFile(metaPath)));
  } else {
    // Default: show summary
    const summaryPath = path.join(sessionDir, 'summary.md');
    const summaryText = readSessionFileIfPresent(summaryPath); // null: missing, or a link
    if (['error', 'crashed'].includes(meta.status)) {
      // An MCP run that failed leaves an empty summary.md, a CLI run leaves none. The reason is file text: fenced.
      const hasText = !!(summaryText || '').trim();
      const reason = `Reason: ${lateErrorText(meta.reason) || 'Unknown error'}`;
      console.log(`${hasText ? 'The' : 'No summary: the'} session ended in status '${meta.status}'.\n${
        fenceSidecarOutput(runTextBlock(hasText ? `${reason}\n\n${SAVED_TEXT_NOTE}\n\n${summaryText}` : reason))}`);
    } else if (summaryText !== null) {
      // Fence the folded-back summary: untrusted model prose (B03).
      console.log(fenceSidecarOutput(runTextBlock(summaryText)));
    } else {
      console.log('No summary available (session may not have been folded).');
    }
  }
}

module.exports = { readSidecar };
