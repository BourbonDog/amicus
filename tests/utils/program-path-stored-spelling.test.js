'use strict';
/**
 * The npm and claude lookups skip PATH entries inside the working folder (src/utils/program-path.js). A PATH
 * entry may spell a trusted folder otherwise than the file system stores it (a macOS entry through the /var
 * link while process.cwd() answers /private/var; a Windows entry under an 8.3 short TEMP): such an entry is
 * still inside, once its trusted-folder prefix is spelled from that folder's real path. Real temp folders hold
 * inert stand-in files that nothing runs. The rows need 8.3 names (Windows); elsewhere they are skipped.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot, shortPath } = require('../helpers/temp-root');

const base = tempRoot('program-path-spelling-');
const longTmp = path.join(base, 'Temporary Folder Long');
fs.mkdirSync(longTmp, { recursive: true });
const shortTmp = shortPath(longTmp);
const realShort = shortTmp ? test : test.skip;
afterAll(() => { fs.rmSync(base, { recursive: true, force: true }); });
afterEach(() => { jest.restoreAllMocks(); });

function standIn(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.cmd`), 'rem stand-in, not run\r\n');
}

realShort('an entry inside the working folder, spelled under the short TEMP, is skipped', () => {
  jest.spyOn(os, 'tmpdir').mockReturnValue(shortTmp);
  const proj = path.join(longTmp, 'proj');
  const other = path.join(base, 'global');
  standIn(path.join(proj, 'node_modules', '.bin'), 'npm');
  standIn(other, 'npm');
  const inside = path.join(shortTmp, 'proj', 'node_modules', '.bin');
  const pp = require('../../src/utils/program-path');
  const env = { PATH: [inside, other].join(';'), PATHEXT: '.CMD' };
  expect(pp.resolveOnPath('npm', { env, cwd: proj, home: 'Z:\\nohome' })).toBe(path.join(other, 'npm.CMD'));
  expect(pp.pathEntriesInside(env, { cwd: proj, home: 'Z:\\nohome' })).toEqual([inside]);
});

// The skip errs towards skipping: an entry spelled otherwise BELOW the trusted folder is compared by its real path.
realShort('an existing entry with a short name below the trusted folder is skipped too (compared by its real path)', () => {
  jest.spyOn(os, 'tmpdir').mockReturnValue(shortTmp);
  const proj = path.join(longTmp, 'Project Folder Long');
  fs.mkdirSync(path.join(proj, 'bin'), { recursive: true });
  const shortProjName = path.basename(shortPath(proj));
  const pp = require('../../src/utils/program-path');
  const entry = path.join(shortTmp, shortProjName, 'bin');
  expect(pp.pathEntriesInside({ PATH: entry }, { cwd: proj, home: 'Z:\\nohome' })).toEqual([entry]);
  // An entry outside the working folder stays a lookup folder.
  expect(pp.pathEntriesInside({ PATH: path.join(base, 'global') }, { cwd: proj, home: 'Z:\\nohome' })).toEqual([]);
});
