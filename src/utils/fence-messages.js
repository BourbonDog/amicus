/**
 * What amicus says when the resolver (utils/fence-resolver.js) refuses an entry: ONE home for the
 * sentences, one per refusal reason, each naming the entry through the one sanitizer
 * (council/run-text.js :: runText) and saying what to do. `named` is the entry as the user's own project
 * spells it; `component` is the refused component itself, judged only by its kind (never echoed raw).
 * Leaf module: ./fence-names and ../council/run-text (itself a leaf over utils/text-sanitize.js) at load time.
 */
'use strict';

const { refusedName } = require('./fence-names');
const { runText } = require('../council/run-text');

/** A Windows reserved device name (CON, NUL, COM1 ...), judged as fence-names.js judges it. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;

/**
 * Why a component the resolver refused by NAME is not used: 'reserved' (a name the platform keeps for a
 * device), 'spelling' (a plain name its parent does not list under that spelling: a short 8.3 name or
 * another spelling of the same entry) or 'not-plain' (a path, a stream, a trailing dot or space, a
 * control character). Pure.
 * @param {unknown} component
 * @param {string} platform
 * @returns {'reserved'|'spelling'|'not-plain'}
 */
function nameKind(component, platform) {
  const c = String(component);
  if (platform === 'win32' && DEVICE.test(c.split('.')[0].replace(/ +$/, ''))) { return 'reserved'; }
  return refusedName(c, platform, false) || /[\\/]/.test(c) ? 'not-plain' : 'spelling';
}

/**
 * The sentence for a refused entry.
 * @param {{reason: string, code?: string, component?: string, platform?: string}} r the resolver's refusal
 * @param {string} named the entry as the project spells it (sanitized here)
 * @param {'sessions'|'run'} where amicus's sessions directory, or a run directory
 * @returns {string}
 */
function refusalSentence(r, named, where) {
  const owner = where === 'run' ? "The run directory's" : "The project's";
  const inside = where === 'run' ? 'a run directory' : "amicus's sessions directory";
  const entry = `${owner} ${runText(String(named))}`;
  if (r.reason === 'outside') { // the resolver's `inside` rule (utils/fence-resolver.js)
    return `${entry} is a link to a folder outside the project. amicus's sessions folder must be inside the project: `
      + 'replace the link with a real directory, or with a link to a folder inside the project.';
  }
  if (r.reason === 'link') {
    return `${entry} is a link inside ${inside}, where amicus creates no links and follows none. `
      + 'Replace it with the real file or directory.';
  }
  if (r.reason === 'name') {
    const kind = nameKind(r.component, r.platform || process.platform);
    if (kind === 'reserved') {
      return `${entry} uses a name Windows reserves for a device (such as CON or NUL), so amicus does not use it. Rename it.`;
    }
    if (kind === 'spelling') {
      return `${entry} is not spelled as the folder stores it (a short 8.3 name or another spelling of the same entry), `
        + 'so amicus does not use it. Use the path exactly as the folder shows it.';
    }
    return `${entry} is not a plain name (a path, a stream, a trailing dot or space, or a control character), so amicus `
      + 'does not use it. Use the session id exactly as `amicus list` shows it.';
  }
  if (r.reason === 'unreadable' && (r.code === 'EACCES' || r.code === 'EPERM')) {
    return `A directory on the way to ${entry.charAt(0).toLowerCase()}${entry.slice(1)} cannot be listed (permission denied), so amicus `
      + 'cannot check it for links and does not use it. Make that directory listable by your user.';
  }
  if (where === 'run') {
    return `${entry} cannot be read (${runText(String(r.code || 'unreadable'))}), so amicus does not use it.`;
  }
  return `${entry} is a link to a network, device or unreadable location, which amicus `
    + 'does not follow. Replace it with a real directory, or with a link to a local one.';
}

/**
 * The launch refusal for a link in an existing out-dir's own listing (council/run-dir-guard.js). The link
 * may be the user's own and unrelated (a node_modules junction with `--out-dir .`), so the sentence leads
 * with the remedy that is always right, a dedicated out-dir, and only then names the entry.
 * @param {string} named the entry, relative to the run dir (sanitized here)
 * @param {string} option how the caller's option is spelled ('--out-dir', 'outDir')
 * @returns {string}
 */
function outDirLinkSentence(named, option) {
  return `Choose a dedicated ${option} (an empty folder, or one only amicus writes to). This one holds a link, `
    + `${runText(String(named))}, and amicus creates no links in a run directory and follows none there, so it writes nothing into it.`;
}

/**
 * The refusal for a run file that is an existing regular file with more than one name on disk (a hard
 * link: utils/run-file-write.js). Writing to it would change the other name's contents too.
 * @param {string} named the file (sanitized here)
 * @param {'run'|'sessions'} [where] a run directory, or a session directory in amicus's sessions directory
 * @returns {string}
 */
function hardLinkSentence(named, where = 'run') {
  const owner = where === 'sessions' ? "The session's" : "The run directory's";
  const remedy = where === 'sessions' ? 'Delete it.' : 'Delete it, or choose a dedicated out-dir (an empty folder).';
  return `${owner} ${runText(String(named))} is a file shared with another name on disk (a hard link), so amicus `
    + `will not write through it. ${remedy}`;
}

/**
 * The refusal for a run or session file name that is taken by something other than a regular file (a FIFO, a
 * socket, a device, a directory: utils/run-file-write.js). Opening a FIFO waits for its other end, so it is not opened.
 * @param {string} named the file (sanitized here)
 * @param {'run'|'sessions'} [where]
 * @returns {string}
 */
function notRegularSentence(named, where = 'run') {
  const owner = where === 'sessions' ? "The session's" : "The run directory's";
  const remedy = where === 'sessions' ? 'Delete it.' : 'Delete it, or choose a dedicated out-dir (an empty folder).';
  return `${owner} ${runText(String(named))} is not a regular file (a FIFO, a socket, a device or a directory), so amicus `
    + `does not open it. ${remedy}`;
}

/**
 * A Workspace row's text for a run dir the resolver refused by NAME (path-fence.js :: fenceRunDir's
 * `spelling`): a recorded path whose spelling its folder does not list; otherwise the unreadable code.
 * @param {{code?: string, spelling?: boolean}} fence fenceRunDir's refusal
 * @returns {string}
 */
function runDirUnreadableText(fence) {
  if (fence.spelling) {
    return 'run dir is not spelled as its folder stores it (a short 8.3 name, another spelling or a reserved name), '
      + 'so amicus does not open it: open the run with the path as the folder shows it';
  }
  return `run dir unreadable (${fence.code})`;
}

/**
 * The refusal for a path an MCP tool argument names (mcp-path-door.js), naming the argument (a fixed key)
 * and the refused entry (sanitized here), and saying what to do. The argument's value is never echoed raw.
 * @param {{reason: string, code?: string, component?: string, platform?: string}} r the door's refusal
 * @param {string} label the argument's name ('briefingFile', 'pack', 'project' ...)
 * @param {string} named the refused entry, relative to the allowed root it lies in
 * @returns {string}
 */
function agentPathSentence(r, label, named) {
  const entry = named === null ? '' : ` (${runText(String(named))})`; // null: name no entry (the value came from a file)
  if (r.reason === 'link') {
    return `${label} goes through a link${entry}, which amicus does not follow for a path an agent passes. `
      + 'Pass the real path instead.';
  }
  if (r.reason === 'name') {
    return `${label} names an entry${entry} that its folder does not list under that spelling (a short 8.3 `
      + 'name, a stream or a reserved name). Pass the path exactly as the folder shows it.';
  }
  if (r.reason === 'not-file') { return `${label} is not a regular file.`; }
  if (r.reason === 'hard-link') {
    return `${label} is a file shared with another name on disk (a hard link), so amicus does not read it over MCP. Pass a file with one name.`;
  }
  if (r.reason === 'missing') { return `${label} does not exist.`; }
  if (r.reason === 'unreadable' && (r.code === 'EACCES' || r.code === 'EPERM')) {
    return `${label} cannot be checked for links: a directory on the way cannot be listed (permission denied).`;
  }
  return `${label} cannot be read (${runText(String(r.code || 'unreadable'))}).`;
}

module.exports = { refusalSentence, nameKind, runDirUnreadableText, outDirLinkSentence, hardLinkSentence, notRegularSentence, agentPathSentence };
