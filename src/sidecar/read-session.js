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
const { runTextBlock, escapeJsonText } = require('../council/run-text');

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
  try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')); } catch { /* legacy/partial */ }

  if (json) {
    const { buildRunResultFromSession, buildWaveResultFromSession } = require('../utils/result-schema');
    const doc = meta.type === 'wave'
      ? buildWaveResultFromSession(project, taskId)
      : buildRunResultFromSession(project, taskId);
    console.log(escapeJsonText(JSON.stringify(doc, null, 2))); // bidi/invisible as escapes: valid JSON, nothing lost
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
    if (fs.existsSync(convPath)) {
      const lines = fs.readFileSync(convPath, 'utf-8').split('\n').filter(Boolean);
      const formatted = lines.map(line => {
        try {
          const msg = JSON.parse(line);
          const time = new Date(msg.timestamp).toLocaleTimeString();
          return `[${msg.role} @ ${time}] ${msg.content}\n`;
        } catch {
          // Skip malformed lines
          return null;
        }
      }).filter(Boolean).join('\n');
      // Fence the WHOLE conversation dump in ONE fence, not per-line: it is
      // untrusted model prose entering an agent's context (B03).
      console.log(fenceSidecarOutput(runTextBlock(formatted)));
    } else {
      console.log('No conversation recorded.');
    }
  } else if (metadata) {
    const metaPath = path.join(sessionDir, 'metadata.json');
    console.log(runTextBlock(fs.readFileSync(metaPath, 'utf-8')));
  } else {
    // Default: show summary
    const summaryPath = path.join(sessionDir, 'summary.md');
    if (fs.existsSync(summaryPath)) {
      // Fence the folded-back summary: untrusted model prose (B03).
      console.log(fenceSidecarOutput(runTextBlock(fs.readFileSync(summaryPath, 'utf-8'))));
    } else {
      console.log('No summary available (session may not have been folded).');
    }
  }
}

module.exports = { readSidecar };
