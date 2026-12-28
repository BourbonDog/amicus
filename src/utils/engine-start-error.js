/**
 * @module utils/engine-start-error
 * What the engine printed when it would not start, without the keys in it (issue 377). The SDK puts that text in its
 * error, and every caller of `opencode-client.js :: startServer` writes the error to a file.
 */
'use strict';

const { redactProviderError } = require('./redact-provider-error');

const LEFT_OUT = '(what the file says is left out here, because it can hold keys)';

/** The engine's sentences that go on with a value from the file ("Expected string, got …"); the path after it is not in quotes. */
const BEFORE_A_VALUE = /, got |Invalid data |Unexpected key with value |Expected exactly one member to match the input /;

/**
 * Measured on engine 1.19.6. For a config file that is not valid JSON it prints the whole file, `{env:NAME}` already
 * replaced by the key, then each mistake with its line of the file again. For a value it does not accept it prints the value.
 * Kept: the file's name, the kind of mistake, the line and column, and what was expected where.
 * @param {string} text
 * @returns {string}
 */
function withoutConfigText(text) {
  const [before, ...rest] = text.split('--- JSONC Input ---');
  const shown = before.split('\n').map((line) => {
    const at = line.search(BEFORE_A_VALUE); // what was expected can be in quotes too, and stays
    return at < 0 ? line : line.slice(0, at) + line.slice(at).replace(/"(?:[^"\\]|\\.)*"/g, '"(left out)"');
  }).join('\n');
  if (!rest.length) { return shown; }
  // From the marker on, only the mistakes are kept. The file can hold the markers itself, so they start at the last one.
  const lines = rest.join('').split('\n').map((line) => line.trimEnd());
  const mistakes = lines.slice(lines.lastIndexOf('--- Errors ---') + 1).filter((line) => /^\w+ at line \d+, column \d+$/.test(line));
  return [shown + LEFT_OUT, ...mistakes].join('\n');
}

/**
 * Take the keys out of a start error, in place, so that it stays the same error for whoever looks at its code.
 * @param {*} err anything a start can reject with; not an Error, or one that cannot be changed: left alone
 */
function maskStartError(err) {
  const clean = (text) => redactProviderError(withoutConfigText(text));
  try {
    if (!(err instanceof Error)) { return; }
    const { message, stack } = err;
    err.message = clean(message);
    if (typeof stack === 'string') { err.stack = clean(stack.replaceAll(message, () => err.message)); }
  } catch { /* a DOMException, a frozen Error, no message: the caller needs the error itself more than a masked one */ }
}

module.exports = { maskStartError };
