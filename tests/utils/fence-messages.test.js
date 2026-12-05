'use strict';
/**
 * Each refusal reason has its own accurate sentence (src/utils/fence-messages.js), through the one
 * sanitizer (council/run-text.js :: runText). The sessions-dir rows go through the real door
 * (session-manager.js :: resolveSessionsPath) over an injected model filesystem, with every real
 * filesystem call on the model's paths refused.
 */
const path = require('path');
const { refusalSentence, nameKind, runDirUnreadableText } = require('../../src/utils/fence-messages');
const { resolveSessionsPath } = require('../../src/session-manager');
const { modelFs } = require('../helpers/model-fs');
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');

const SPELLING = /is not spelled as the folder stores it \(a short 8\.3 name or another spelling of the same entry\), so amicus does not use it\. Use the path exactly as the folder shows it\.$/;
const RESERVED = /uses a name Windows reserves for a device \(such as CON or NUL\), so amicus does not use it\. Rename it\.$/;
const NOT_PLAIN = /is not a plain name \(a path, a stream, a trailing dot or space, or a control character\), so amicus does not use it\./;
const UNLISTABLE = /^A directory on the way to the project's \.claude[\\/]amicus_sessions cannot be listed \(permission denied\), so amicus cannot check it for links and does not use it\. Make that directory listable by your user\.$/;

test.each([
  ['CON', 'win32', 'reserved'], ['nul.txt', 'win32', 'reserved'], ['CON', 'linux', 'spelling'],
  ['VICTIM~1', 'win32', 'spelling'], ['x.', 'win32', 'not-plain'], ['a/b', 'linux', 'not-plain'], [`x${String.fromCharCode(1)}`, 'linux', 'not-plain'],
])('nameKind(%j, %s) is %s', (c, platform, kind) => { expect(nameKind(c, platform)).toBe(kind); });

describe('through the sessions dir\'s door, on a win32 model filesystem', () => {
  const W = path.win32;
  const proj = 'C:\\m\\proj';
  const sessions = W.join(proj, '.claude', 'amicus_sessions');
  const nodes = { 'C:\\': 'dir', 'C:\\m': 'dir', [proj]: 'dir', [W.join(proj, '.claude')]: 'dir', [sessions]: 'dir', [W.join(sessions, 'victimlongname')]: 'dir' };
  const run = (rel, fs) => {
    const spy = installFsTouchSpy(['\\m\\proj', '/m/proj']);
    try { return resolveSessionsPath(proj, rel, { fs, platform: 'win32', memo: null }); } finally { spy.uninstall(); }
  };
  test('an 8.3 short name of an existing session: the spelling sentence', () => {
    const m = modelFs('win32', nodes, { [W.join(sessions, 'VICTIM~1')]: W.join(sessions, 'victimlongname') });
    expect(run('VICTIM~1', m.fs).message).toMatch(SPELLING);
  });
  test('a reserved device name: the reserved sentence', () => {
    expect(run('CON', modelFs('win32', nodes).fs).message).toMatch(RESERVED);
  });
  test('a trailing dot: not a plain name', () => {
    expect(run('x.', modelFs('win32', nodes).fs).message).toMatch(NOT_PLAIN);
  });
  test('a directory on the way that cannot be listed: says so, not "a link"', () => {
    const m = modelFs('win32', nodes);
    const denied = { ...m.fs, readdirSync: (p, o) => {
      if (W.resolve(p).toLowerCase() === W.join(proj, '.claude').toLowerCase()) { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }
      return m.fs.readdirSync(p, o);
    } };
    const r = run('', denied);
    expect(r.message).toMatch(UNLISTABLE);
    expect(r.message).not.toMatch(/a link/);
  });
});

test('a run directory entry that cannot be read names the code, not a link', () => {
  expect(refusalSentence({ reason: 'unreadable', code: 'EIO' }, '.claude/amicus_sessions/l1', 'run'))
    .toBe("The run directory's .claude/amicus_sessions/l1 cannot be read (EIO), so amicus does not use it.");
});

test('the entry is named through the sanitizer: a control character never reaches the text', () => {
  const s = refusalSentence({ reason: 'link' }, `a${String.fromCharCode(27)}[31mb`, 'sessions');
  expect([...s].some((ch) => ch.codePointAt(0) < 32)).toBe(false);
});

test('the Workspace row: a spelling refusal says so; any other unreadable run dir keeps its code', () => {
  expect(runDirUnreadableText({ code: 'ENOENT', spelling: true })).toMatch(/^run dir is not spelled as its folder stores it/);
  expect(runDirUnreadableText({ code: 'EACCES' })).toBe('run dir unreadable (EACCES)');
});

// Polish round (N4): a link found in an existing out-dir's own listing may be the user's own, unrelated link
// (a node_modules junction with `--out-dir .`): the launch refusal leads with the remedy that is always
// right, a dedicated out-dir, then names the entry. (N1): a hard-linked run file has its own sentence.
test('the launch refusal for a link in an out-dir leads with a dedicated out-dir, then names the entry', () => {
  const { outDirLinkSentence } = require('../../src/utils/fence-messages');
  expect(outDirLinkSentence('node_modules', '--out-dir')).toBe('Choose a dedicated --out-dir (an empty folder, or one only amicus '
    + 'writes to). This one holds a link, node_modules, and amicus creates no links in a run directory and follows none there, '
    + 'so it writes nothing into it.');
  expect(outDirLinkSentence('_scratch/x', 'outDir')).toMatch(/^Choose a dedicated outDir \(/);
  expect([...outDirLinkSentence(`a${String.fromCharCode(27)}b`, '--out-dir')].some((ch) => ch.codePointAt(0) < 32)).toBe(false);
});
test('a hard-linked run file: shared with another name on disk, not written through', () => {
  const { hardLinkSentence } = require('../../src/utils/fence-messages');
  expect(hardLinkSentence('report.html')).toBe("The run directory's report.html is a file shared with another name on disk "
    + '(a hard link), so amicus will not write through it. Delete it, or choose a dedicated out-dir (an empty folder).');
});
