/** A saved conversation.jsonl as text: for a reopened session's prompt (resume, continue) and for `amicus read --conversation` */

/** The parsed lines of a conversation.jsonl; a line that does not parse is skipped. */
function parseConversation(jsonl) {
  return jsonl.split('\n').filter(Boolean).map(line => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

/** One message's text. The two tool shapes are the ones conversation-mirror.js :: mirrorMessages writes. */
function messageText(m) {
  if (m.toolCall) {
    return ['Tool call:', m.toolCall.name || 'unnamed tool', JSON.stringify(m.toolCall.input)].filter(Boolean).join(' ');
  }
  const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content) || '(no content)';
  return m.type === 'tool_result' ? `Tool ${m.isError ? 'error' : 'result'}: ${text}` : text;
}

/** The messages as readable text, one `[role @ time]` block each. */
function formatMessages(messages) {
  return messages.map(m => {
    const time = m.timestamp ? new Date(m.timestamp).toLocaleTimeString() : '';
    return `[${m.role} @ ${time}] ${messageText(m)}`;
  }).join('\n\n');
}

/** A conversation.jsonl as readable text: what continue sends and `amicus read --conversation` prints. */
function formatConversation(jsonl) { return formatMessages(parseConversation(jsonl)); }

/** The heading a headless resume prompt starts with (resume.js :: buildResumeUserMessage). */
const RESUME_HEADING = '## PREVIOUS CONVERSATION\n';

/**
 * The same for a resume. Left out: the system prompt (sent again on its own, and logged again by every resume) and the
 * resume prompts that versions up to 4.23.1 logged, each a copy of all the lines before it.
 */
function formatForResume(jsonl) {
  return formatMessages(parseConversation(jsonl).filter(m =>
    m.role !== 'system' && !(m.role === 'user' && String(m.content).startsWith(RESUME_HEADING))));
}

/** The newest part of a formatted conversation that fits (4 characters a token), saying so when text was cut. */
function capConversation(text, maxTokens = 80000) {
  const start = text.length - maxTokens * 4;
  if (!(start > 0)) { return text; } // also for a cap that is not a number
  const kept = text.slice(start).replace(/^[\uDC00-\uDFFF]/, ''); // never starts on half a surrogate pair
  return `[Earlier messages were left out: only the newest part of this conversation is shown.]\n\n${kept}`;
}

module.exports = { RESUME_HEADING, parseConversation, formatConversation, formatForResume, capConversation };
