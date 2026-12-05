'use strict';

/**
 * A model filesystem for the resolver (src/utils/fence-resolver.js) on its own: `nodes` maps a path to
 * 'dir', 'file' or {link: target, enoent?: true} (`enoent`: lstat answers ENOENT for this link, while
 * its parent's listing still shows it, which is what Windows does for a junction whose target cannot be
 * reached). Lookups follow the platform's case rule (win32 and darwin fold
 * case, linux does not); a listing returns each entry's name exactly as it was given, so a spelling
 * that differs from it (another letter case, a short name) is visible as such. `aliases` maps a path
 * spelling the model's lstat should answer for (an 8.3 short name, say) to the entry it names, as the
 * operating system does. Every call is recorded. Pair it with an fs spy that refuses every REAL call.
 * @param {'win32'|'darwin'|'linux'} platform
 * @param {Object<string, ('dir'|'file'|{link: string})>} nodes
 * @param {Object<string, string>} [aliases]
 */
function modelFs(platform, nodes, aliases = {}) {
  const path = require('path');
  const P = platform === 'win32' ? path.win32 : path.posix;
  const fold = platform === 'linux' ? (s) => s : (s) => s.toLowerCase();
  const key = (p) => fold(P.resolve(p));
  const map = new Map(Object.entries(nodes).map(([k, v]) => [key(k), { name: P.basename(P.resolve(k)), v }]));
  const alias = new Map(Object.entries(aliases).map(([a, to]) => [key(a), key(to)]));
  const calls = [];
  const fail = (code, p) => Object.assign(new Error(`${code} ${p}`), { code });
  const node = (p) => {
    const k = alias.get(key(p)) || key(p);
    if (!map.has(k)) { throw fail('ENOENT', p); }
    return map.get(k).v;
  };
  const isLink = (n) => typeof n === 'object';
  return {
    calls,
    set(p, v) { map.set(key(p), { name: P.basename(P.resolve(p)), v }); },
    fs: {
      realpathSync: (p) => { calls.push(['realpath', p]); node(p); return P.resolve(p); },
      lstatSync: (p) => {
        calls.push(['lstat', p]);
        const n = node(p);
        if (n && n.enoent) { throw fail('ENOENT', p); } // as Windows answers for a junction to an unreachable target
        return { isSymbolicLink: () => isLink(n), isFile: () => n === 'file' }; // a regular-file answer for the write helper
      },
      readlinkSync: (p) => { calls.push(['readlink', p]); const n = node(p); if (!isLink(n)) { throw fail('EINVAL', p); } return n.link; },
      readdirSync: (p, o) => {
        calls.push(['readdir', p]);
        if (node(p) !== 'dir') { throw fail('ENOTDIR', p); }
        const base = alias.get(key(p)) || key(p);
        const names = [...map.entries()].filter(([k]) => P.dirname(k) === base && k !== base);
        return names.map(([, e]) => (o && o.withFileTypes ? { name: e.name, isSymbolicLink: () => isLink(e.v) } : e.name));
      },
    },
  };
}

module.exports = { modelFs };
