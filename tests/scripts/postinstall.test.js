/** Tests for the skill-install half of scripts/postinstall.js (MCP registration not exercised). */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { installSkill, installCouncilSkill, COUNCIL_FILES } = require('../../scripts/postinstall');

describe('postinstall skill installation', () => {
  let homeDir;
  let homeSpy;
  let logSpy;
  let savedConfigDir;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-postinstall-'));
    savedConfigDir = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = path.join(homeDir, 'config');
    homeSpy = jest.spyOn(os, 'homedir').mockReturnValue(homeDir);
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    if (savedConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedConfigDir; }
    homeSpy.mockRestore();
    logSpy.mockRestore();
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  const councilDest = () => path.join(homeDir, '.claude', 'skills', 'second-opinion');

  test('installSkill copies the chat skill to ~/.claude/skills/sidecar/', () => {
    installSkill();
    const dest = path.join(homeDir, '.claude', 'skills', 'sidecar', 'SKILL.md');
    expect(fs.existsSync(dest)).toBe(true);
    expect(fs.readFileSync(dest, 'utf-8')).toContain('name: sidecar');
  });

  test('COUNCIL_FILES lists the files of the council skill', () => {
    expect(COUNCIL_FILES).toEqual(['SKILL.md', 'COUNCIL-DESIGN.md', 'SEAT-BRIEFS.md', 'MANUAL-ORCHESTRATION.md', 'MODEL-NOTES.md']);
  });

  test('fresh install copies all council files', () => {
    installCouncilSkill();
    for (const file of COUNCIL_FILES) {
      expect(fs.existsSync(path.join(councilDest(), file))).toBe(true);
    }
  });

  test('MODEL-NOTES.md edited by the user is moved, never lost', () => {
    fs.mkdirSync(councilDest(), { recursive: true });
    fs.writeFileSync(path.join(councilDest(), 'MODEL-NOTES.md'), 'USER LEARNED DATA');
    installCouncilSkill();
    expect(fs.readFileSync(path.join(homeDir, 'config', 'model-notes.md'), 'utf-8')).toBe('USER LEARNED DATA');
  });

  test.each(COUNCIL_FILES)('%s is overwritten on update', (file) => {
    fs.mkdirSync(councilDest(), { recursive: true });
    fs.writeFileSync(path.join(councilDest(), file), 'stale');
    installCouncilSkill();
    const shipped = path.join(__dirname, '..', '..', 'skills', 'second-opinion', file);
    expect(fs.readFileSync(path.join(councilDest(), file), 'utf-8')).toBe(fs.readFileSync(shipped, 'utf-8'));
  });

  test('a missing source file warns but never throws (warn-don\'t-fail)', () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => installCouncilSkill(path.join(homeDir, 'no-such-source'))).not.toThrow();
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('Warning'));
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('Council skill installed'));
    errSpy.mockRestore();
  });
});
