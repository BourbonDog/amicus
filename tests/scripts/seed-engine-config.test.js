'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { seedEngineConfigDir, PLUGIN } = require('../../scripts/seed-engine-config');

const ENGINE_VERSION = require('../../package.json').dependencies['opencode-ai'];

describe('seedEngineConfigDir (B-CL-32: skip the engine\'s first-start plugin install in sandboxes)', () => {
  let home;
  beforeEach(() => { home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seed-engine-'))); });
  afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

  test('an empty config home gets the three things the engine checks before it installs', () => {
    const r = seedEngineConfigDir(home);
    const dir = path.join(home, 'opencode');
    expect(r).toEqual({ dir, seeded: true });
    expect(fs.statSync(path.join(dir, 'node_modules')).isDirectory()).toBe(true);
    expect(fs.readdirSync(path.join(dir, 'node_modules'))).toEqual([]);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
    expect(pkg).toEqual({ dependencies: { [PLUGIN]: ENGINE_VERSION } });
    // the engine's own check: every dependency package.json names is listed by the lock's root entry
    expect(Object.keys(lock.packages[''].dependencies)).toEqual(Object.keys(pkg.dependencies));
  });

  test.each(['package.json', 'package-lock.json', 'node_modules'])('a folder that already has %s is left untouched', (name) => {
    const dir = path.join(home, 'opencode');
    fs.mkdirSync(dir, { recursive: true });
    if (name === 'node_modules') { fs.mkdirSync(path.join(dir, name)); } else { fs.writeFileSync(path.join(dir, name), '{"mine":true}'); }
    const before = fs.readdirSync(dir);
    const r = seedEngineConfigDir(home);
    expect(r).toEqual({ dir, seeded: false, why: `${name} already exists` });
    expect(fs.readdirSync(dir)).toEqual(before);
    if (name !== 'node_modules') { expect(fs.readFileSync(path.join(dir, name), 'utf8')).toBe('{"mine":true}'); }
  });

  test('a config home that cannot be written reports why and throws nothing', () => {
    const file = path.join(home, 'not-a-folder');
    fs.writeFileSync(file, 'x');
    const r = seedEngineConfigDir(file);
    expect(r.seeded).toBe(false);
    expect(typeof r.why).toBe('string');
  });

  test('seeding twice changes nothing the second time', () => {
    seedEngineConfigDir(home);
    const r = seedEngineConfigDir(home);
    expect(r.seeded).toBe(false);
  });
});
