/**
 * The drift notice a resumed session's prompt carries (moved verbatim out of resume.js for the size gate;
 * resume.js re-exports it).
 */
'use strict';

/** Build drift warning message */
function buildDriftWarning(changedFiles, lastActivityTime) {
  const timeSince = Date.now() - lastActivityTime;
  const hours = Math.floor(timeSince / 3600000);

  return `
## ⚠️ RESUME NOTICE

This session is being resumed after a pause. **The file system has changed since your last message.**

**Time since last activity:** ${hours > 0 ? hours + ' hours' : 'Less than an hour'}

**Changed files:**
${changedFiles.map(f => `- ${f}`).join('\n')}

Please verify your previous findings against the current state of these files before continuing.
`;
}

module.exports = { buildDriftWarning };
