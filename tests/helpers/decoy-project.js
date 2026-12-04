// tests/helpers/decoy-project.js
'use strict';

/**
 * A temp folder standing in for a project, with marker-writing script decoys planted under program
 * names. A decoy, if anything ever ran it, writes one marker file into a separate temp folder and
 * does nothing else. Only Windows batch files (.cmd, .bat) and extensionless shell scripts are
 * planted: never a copied, renamed or compiled binary, never a .com or .exe.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * @param {Array<[string, string]>} decoys [base name, extension] pairs; extension '.cmd', '.bat' or ''
 * @returns {{dir: string, markers: string, ran: () => string[], cleanup: () => void}}
 */
function plantDecoys(decoys) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'decoy-project-'));
  const dir = path.join(root, 'project');
  const markers = path.join(root, 'markers');
  fs.mkdirSync(dir);
  fs.mkdirSync(markers);
  for (const [base, ext] of decoys) {
    if (!['.cmd', '.bat', ''].includes(ext)) { throw new Error(`decoy extension not allowed: ${ext}`); }
    const marker = path.join(markers, `${base}${ext || '.noext'}.ran`);
    const file = path.join(dir, base + ext);
    fs.writeFileSync(file, ext ? `@echo decoy>"${marker}"\r\n` : `#!/bin/sh\necho decoy > "${marker}"\n`);
    if (!ext) { fs.chmodSync(file, 0o755); }
  }
  return {
    dir,
    markers,
    ran: () => fs.readdirSync(markers),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

module.exports = { plantDecoys };
