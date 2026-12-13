'use strict';
/**
 * scripts/probe-sandbox.js :: prepareOuterAsync, the `--prepare-engine` mode (engine first-start prepare).
 *
 * With the flag, the probe's engine folder is filled by src/utils/engine-prepare-folder.js ::
 * runNpmInstall (npm, into a sandbox cache) instead of scripts/seed-engine-config.js, so the
 * canary proves the engine accepts the folder amicus itself prepares. Everything the mode calls is
 * injected here: no npm runs and no engine starts.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const sb = require('../scripts/probe-sandbox');

describe('probe-sandbox --prepare-engine', () => {
  const homes = [];
  afterEach(() => { for (const h of homes.splice(0)) { fs.rmSync(h, { recursive: true, force: true }); } });
  const deps = (over = {}) => ({
    seedEngineConfigDir: jest.fn(() => ({ seeded: true })),
    runNpmInstall: jest.fn(async () => ({ ok: true, ms: 1234 })),
    isFolderPrepared: jest.fn(() => true),
    engineVersion: jest.fn(() => '9.9.9'),
    ...over,
  });
  const prep = async (args, d) => {
    const r = await sb.prepareOuterAsync(args, path.join(os.tmpdir(), 'x.json'), d);
    homes.push(r.sandboxHome);
    return r;
  };

  it('runs npm into the sandbox engine folder with a sandbox cache, and never seeds', async () => {
    const d = deps();
    const r = await prep(['--prepare-engine'], d);
    const folder = path.join(r.env.XDG_CONFIG_HOME, 'opencode');
    expect(d.seedEngineConfigDir).not.toHaveBeenCalled();
    expect(d.runNpmInstall).toHaveBeenCalledTimes(1);
    const [dir, opts] = d.runNpmInstall.mock.calls[0];
    expect(dir).toBe(folder);
    expect(opts.version).toBe('9.9.9');
    expect(opts.env.npm_config_cache).toBe(path.join(r.sandboxHome, 'npm-cache'));
    expect(r.env.npm_config_cache).not.toBe(opts.env.npm_config_cache); // the engine's own environment is untouched
    expect(fs.statSync(folder).isDirectory()).toBe(true);
    expect(r.innerArgs).toContain('--prepare-engine');
    expect(JSON.parse(r.env.AMICUS_PROBE_PREPARE)).toEqual({ npmOk: true, npmMs: 1234, preparedBefore: true });
  });

  // H6c (council round 2): npm runs in the sandbox's own environment (its HOME, its scrubbed credentials) plus a
  // sandbox npm cache, never in this process's environment.
  it("gives npm the sandbox's environment plus the sandbox npm cache, not process.env", async () => {
    const d = deps();
    const r = await prep(['--prepare-engine'], d);
    const [, opts] = d.runNpmInstall.mock.calls[0];
    const { AMICUS_PROBE_PREPARE: _written, ...sandboxEnv } = r.env; // written after npm ran
    expect(opts.env).toEqual({ ...sandboxEnv, npm_config_cache: path.join(r.sandboxHome, 'npm-cache') });
    expect(opts.env.HOME).toBe(r.env.HOME);
    expect(opts.env.HOME).not.toBe(process.env.HOME);
    expect(r.env.npm_config_cache).not.toBe(opts.env.npm_config_cache); // a copy: the sandbox env itself is not changed
  });

  it("reports a failed npm, npm's cause, and an unprepared folder without throwing", async () => {
    const cause = 'npm exited with code 1: npm ERR! code ECONNRESET';
    const d = deps({ runNpmInstall: jest.fn(async () => ({ ok: false, ms: 5, cause })), isFolderPrepared: jest.fn(() => false) });
    const r = await prep(['--prepare-engine'], d);
    // final review C1: the cause reaches the inner half (and from there the digest's engineFolder.cause)
    expect(JSON.parse(r.env.AMICUS_PROBE_PREPARE)).toEqual({ npmOk: false, npmMs: 5, preparedBefore: false, cause });
  });

  it('without the flag it seeds as before and runs no npm', async () => {
    const d = deps();
    const r = await prep([], d);
    expect(d.seedEngineConfigDir).toHaveBeenCalledWith(r.env.XDG_CONFIG_HOME);
    expect(d.runNpmInstall).not.toHaveBeenCalled();
    expect(r.env.AMICUS_PROBE_PREPARE).toBeUndefined();
  });

  it('snapshotFolder sees a changed or created file, and only those', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'));
    homes.push(dir);
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    const a = sb.snapshotFolder(dir);
    expect(sb.snapshotFolder(dir)).toEqual(a);
    fs.writeFileSync(path.join(dir, 'package.json'), '{"a":1}');
    expect(sb.snapshotFolder(dir)).not.toEqual(a);
  });
});
