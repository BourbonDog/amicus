'use strict';

/**
 * The body of a text wrapped by src/utils/untrusted-fence.js :: fenceSidecarOutput (the notice lines and
 * the tags removed). Throws when the text is not one fenced block, so a test cannot pass on unfenced text.
 * @param {string} text
 * @returns {string}
 */
function fencedBody(text) {
  const m = /^<untrusted_sidecar_output[^>]*>\n[\s\S]*?\n\n([\s\S]*)\n<\/untrusted_sidecar_output>$/.exec(String(text));
  if (!m) { throw new Error('not one fenced block'); }
  return m[1];
}

module.exports = { fencedBody };
