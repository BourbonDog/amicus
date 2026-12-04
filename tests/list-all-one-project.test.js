'use strict';
/**
 * `amicus list --all` names each project once, however many spellings the session index holds for it: the
 * CLI records a project the way its cwd is spelled (a junction or symlink spelling), the MCP server the
 * physical folder. Projects are grouped by their real path (the index is the user's own file, so its
 * entries are trusted roots: utils/trusted-real.js), so a session is listed once.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

let root;
beforeEach(() => { root = tempRoot('list-all-'); });
afterEach(() => { jest.restoreAllMocks(); try { fs.unlinkSync(path.join(root, 'jproj')); } catch { /* gone */ } fs.rmSync(root, { recursive: true, force: true }); });

test('a project recorded under its link spelling and its physical spelling is listed once', () => {
  const proj = path.join(root, 'proj');
  for (const id of ['cafe0001', 'cafe0002']) {
    const d = path.join(proj, '.claude', 'amicus_sessions', id);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'metadata.json'), JSON.stringify({ taskId: id, status: 'complete', model: 'm', createdAt: new Date().toISOString() }));
  }
  fs.symlinkSync(proj, path.join(root, 'jproj'), process.platform === 'win32' ? 'junction' : 'dir');
  jest.spyOn(require('../src/utils/session-index'), 'readIndex').mockReturnValue({ cafe0001: path.join(root, 'jproj'), cafe0002: proj });
  const other = path.join(root, 'elsewhere'); fs.mkdirSync(other);
  const rows = require('../src/sidecar/read').enumerateAllProjects({ project: other });
  expect(rows.map((r) => r.id).sort()).toEqual(['cafe0001', 'cafe0002']);
});
