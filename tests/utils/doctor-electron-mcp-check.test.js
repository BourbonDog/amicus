// tests/utils/doctor-electron-mcp-check.test.js
'use strict';
const path = require('path');
const {
  evaluateElectronInstalls, evaluateElectronMcp, evaluateElectronInteractive, scanElectronInstalls,
} = require('../../src/utils/doctor-electron-mcp-check');
const HINTS = require('../../src/utils/remediation-hints');
const { refuseUnlistedArtifact } = require('../../src/sidecar/electron-refuse');

const npxPkg = (hash) => path.join('C:', 'cache', '_npx', hash, 'node_modules', 'amicus');
const npxEl = (hash) => path.join('C:', 'cache', '_npx', hash, 'node_modules', 'electron');
const npxCopy = (hash, state) => ({
  kind: 'npx', pkgDir: npxPkg(hash),
  electronDir: state === 'package-missing' ? null : npxEl(hash),
  state,
});

// Doctor dep double: canned scan result.
const withScan = (scan) => ({ scanElectronInstalls: () => scan });

describe('evaluateElectronInstalls', () => {
  test('id and name identify the dedicated MCP-launch-path check', () => {
    const r = evaluateElectronInstalls(withScan({ installs: [], mcpLaunch: 'none' }));
    expect(r.id).toBe('electron-mcp');
    expect(r.name).toBe('Electron (MCP launch path)');
  });

  test('no amicus MCP registered → ok, not checked', () => {
    const r = evaluateElectronInstalls(withScan({ installs: [], mcpLaunch: 'none' }));
    expect(r.status).toBe('ok');
    expect(r.message).toMatch(/no amicus MCP registered/i);
  });

  test('fixed-path launch → ok, deferred to the running-copy Electron check', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [{ kind: 'running', pkgDir: path.join('C:', 'g', 'amicus'), electronDir: null, state: 'package-missing' }],
      mcpLaunch: 'path',
    }));
    expect(r.status).toBe('ok');
    expect(r.message).toMatch(/fixed path/i);
  });

  test('npx launch, no cached copy yet → warn (cannot inspect)', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [{ kind: 'running', pkgDir: path.join('C:', 'g', 'amicus'), electronDir: '/x', state: 'ok' }],
      mcpLaunch: 'npx',
    }));
    expect(r.status).toBe('warn');
    expect(r.message).toMatch(/no cached copy/i);
  });

  test('npx launch, all cached copies ok → ok', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [npxCopy('a', 'ok'), npxCopy('b', 'ok')],
      mcpLaunch: 'npx',
    }));
    expect(r.status).toBe('ok');
    expect(r.message).toMatch(/electron present/i);
  });

  test('single copy, binary-missing → WARN distinguishing "binary missing" and naming both dirs', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [npxCopy('only', 'binary-missing')],
      mcpLaunch: 'npx',
    }));
    expect(r.status).toBe('warn');
    expect(r.message).toMatch(/binary missing/i);
    expect(r.message).not.toMatch(/not installed/i);
    expect(r.message).toContain(npxPkg('only'));
    expect(r.message).toContain(npxEl('only'));
    expect(r.hint).toBe(HINTS.doctorFix);
  });

  test('single copy, package-missing → WARN saying "not installed" (headless still works), no repair hint pressure', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [npxCopy('only', 'package-missing')],
      mcpLaunch: 'npx',
    }));
    expect(r.status).toBe('warn');
    expect(r.message).toMatch(/not installed/i);
    expect(r.message).not.toMatch(/binary missing/i);
    expect(r.message).toMatch(/headless still works/i);
  });

  test('multiple copies, one broken → warn naming the broken copy only', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [npxCopy('good', 'ok'), npxCopy('bad', 'binary-missing')],
      mcpLaunch: 'npx',
    }));
    expect(r.status).toBe('warn');
    expect(r.message).toContain(npxPkg('bad'));
    expect(r.message).not.toContain(npxPkg('good'));
  });

  test('unknown launch is treated like npx', () => {
    const r = evaluateElectronInstalls(withScan({
      installs: [npxCopy('only', 'binary-missing')],
      mcpLaunch: 'unknown',
    }));
    expect(r.status).toBe('warn');
  });
});

describe('evaluateElectronMcp (--fix)', () => {
  test('without fix, returns the plain verdict', async () => {
    const r = await evaluateElectronMcp(withScan({ installs: [npxCopy('only', 'binary-missing')], mcpLaunch: 'npx' }));
    expect(r.status).toBe('warn');
    expect(r.message).toMatch(/binary missing/i);
  });

  test('--fix heals a binary-missing npx copy via repairElectron({electronDir}) and reports self-healed', async () => {
    const healed = { v: false };
    const scan = () => ({
      installs: [{ kind: 'npx', pkgDir: npxPkg('h1'), electronDir: npxEl('h1'), state: healed.v ? 'ok' : 'binary-missing' }],
      mcpLaunch: 'npx',
    });
    const repairElectron = jest.fn(async ({ electronDir }) => { healed.v = true; return { repaired: true, electronDir }; });
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(repairElectron).toHaveBeenCalledTimes(1);
    expect(repairElectron.mock.calls[0][0].electronDir).toBe(npxEl('h1'));
    expect(r.status).toBe('ok');
    expect(r.message).toMatch(/self-healed/i);
  });

  test('--fix NEVER calls repairElectron for a package-missing copy (no package to repair into)', async () => {
    const repairElectron = jest.fn();
    const r = await evaluateElectronMcp({
      scanElectronInstalls: () => ({ installs: [npxCopy('h1', 'package-missing')], mcpLaunch: 'npx' }),
      fix: true, repairElectron,
    });
    expect(repairElectron).not.toHaveBeenCalled();
    expect(r.status).toBe('warn');
  });

  test('--fix that cannot heal reports "self-heal incomplete" with the reason', async () => {
    const scan = () => ({ installs: [npxCopy('h1', 'binary-missing')], mcpLaunch: 'npx' });
    const repairElectron = jest.fn(async () => ({ repaired: false, reason: 'antivirus quarantine' }));
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(r.status).toBe('warn');
    expect(r.message).toMatch(/self-heal incomplete/i);
    expect(r.message).toMatch(/antivirus quarantine/i);
  });

  test('--fix does not call repairElectron when already healthy', async () => {
    const repairElectron = jest.fn();
    const r = await evaluateElectronMcp({
      scanElectronInstalls: () => ({ installs: [npxCopy('h1', 'ok')], mcpLaunch: 'npx' }),
      fix: true, repairElectron,
    });
    expect(repairElectron).not.toHaveBeenCalled();
    expect(r.status).toBe('ok');
  });

  test('a throwing repairElectron is caught and reported, never propagated', async () => {
    const scan = () => ({ installs: [npxCopy('h1', 'binary-missing')], mcpLaunch: 'npx' });
    const repairElectron = jest.fn(async () => { throw new Error('disk full'); });
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(r.status).toBe('warn');
    expect(r.message).toMatch(/disk full/i);
  });

  // v4.6 Plan 3 Task 3: repair-success rows carry a structured fixed/fixDetail
  // fact so the doctor-degrade collector never has to parse prose. Prose stays
  // byte-identical — this only ADDS fields.
  test('a full self-heal marks the row fixed with a human-ready detail', async () => {
    const healed = { v: false };
    const scan = () => ({
      installs: [{ kind: 'npx', pkgDir: npxPkg('h1'), electronDir: npxEl('h1'), state: healed.v ? 'ok' : 'binary-missing' }],
      mcpLaunch: 'npx',
    });
    const repairElectron = jest.fn(async ({ electronDir }) => { healed.v = true; return { repaired: true, electronDir }; });
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(r.fixed).toBe(true);
    expect(r.fixDetail).toBe('self-healed 1 npx-cache copy');
    expect(r.message).toBe('electron present in 1 npx-cache copy (self-healed 1 npx-cache copy)'); // prose byte-identical, exact
  });

  test('a repair that heals nothing does NOT mark fixed', async () => {
    const scan = () => ({ installs: [npxCopy('h1', 'binary-missing')], mcpLaunch: 'npx' });
    const repairElectron = jest.fn(async () => ({ repaired: false, reason: 'antivirus quarantine' }));
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(r.fixed).toBeUndefined();
  });

  test('a partial self-heal (one healed, one still broken) marks fixed with the healed count, status stays warn', async () => {
    const healed = { h1: false };
    const scan = () => ({
      installs: [
        { kind: 'npx', pkgDir: npxPkg('h1'), electronDir: npxEl('h1'), state: healed.h1 ? 'ok' : 'binary-missing' },
        { kind: 'npx', pkgDir: npxPkg('h2'), electronDir: npxEl('h2'), state: 'binary-missing' },
      ],
      mcpLaunch: 'npx',
    });
    const repairElectron = jest.fn(async ({ electronDir }) => {
      if (electronDir === npxEl('h1')) { healed.h1 = true; return { repaired: true }; }
      return { repaired: false, reason: 'antivirus quarantine' };
    });
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(r.fixed).toBe(true);
    expect(r.fixDetail).toBe('self-healed 1 npx-cache copy');
    expect(r.status).toBe('warn'); // the existing ambiguity rule is untouched
    expect(r.message).toBe(
      `electron unavailable in 1/2 npx-cache copies: ${npxPkg('h2')} (binary missing; electron dir: ${npxEl('h2')}); self-heal incomplete: ${npxEl('h2')} — antivirus quarantine`,
    ); // prose byte-identical, exact
  });

  // Reviewer follow-up: the bare `: { ...after, ...fixFields }` fallback (no
  // `failed` list — every ATTEMPTED repair succeeded) is reached whenever an
  // unattempted, unhealable copy (package-missing; never enters `repairable`)
  // keeps `after.status` off 'ok'. Distinct branch from the "self-heal
  // incomplete" partial case above, which requires >=1 attempted failure.
  test('an unattempted (package-missing) copy left broken, alongside a fully successful repair, still marks fixed via the bare fallback branch', async () => {
    const healed = { h1: false };
    const scan = () => ({
      installs: [
        { kind: 'npx', pkgDir: npxPkg('h1'), electronDir: npxEl('h1'), state: healed.h1 ? 'ok' : 'binary-missing' },
        npxCopy('h2', 'package-missing'),
      ],
      mcpLaunch: 'npx',
    });
    const repairElectron = jest.fn(async ({ electronDir }) => { healed.h1 = true; return { repaired: true, electronDir }; });
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(repairElectron).toHaveBeenCalledTimes(1); // package-missing is never attempted — nothing to repair into
    expect(r.fixed).toBe(true);
    expect(r.fixDetail).toBe('self-healed 1 npx-cache copy');
    expect(r.status).toBe('warn'); // unchanged from what this scenario already produced pre-flag
    expect(r.message).toBe(`electron unavailable in 1/2 npx-cache copies: ${npxPkg('h2')} (not installed)`);
    expect(r.message).not.toMatch(/self-heal incomplete/i); // the bare-fallback branch, not the failed-join branch
  });

  // D-02 (I2): a repair REFUSED as `unlisted` names its own fix: repair that copy with its
  // own amicus (`npx -y amicus@latest doctor --fix` for the copy the MCP launches). The
  // generic `→ amicus doctor --fix` hint under it named the command that had just refused,
  // and its "no reinstall" contradicted the reason's "reinstall amicus" in the same report.
  //
  // NAMED MUTANTS
  //   UNLISTEDHINTGENERIC doctor-electron-mcp-check.js :: evaluateElectronMcp -- keep
  //     `after.hint` even when every failure is `unlisted`.
  //     KILLED (R-B3, 2026-09-28): tests/utils/doctor-electron-mcp-check.test.js:252, `expect(r.hint).toContain('npx -y ...')`.
  //   UNLISTEDHINTANY doctor-electron-mcp-check.js :: evaluateElectronMcp -- `.every` ->
  //     `.some`, so a MIXED failure loses the generic hint too.
  //     KILLED (R-B3, 2026-09-28): tests/utils/doctor-electron-mcp-check.test.js:265, `expect(r.hint).toBe(HINTS.doctorFix)`.
  test('a repair REFUSED as unlisted points the hint at the refusal\'s own command, not back at doctor --fix (UNLISTEDHINTGENERIC)', async () => {
    const refused = refuseUnlistedArtifact({
      anchor: { table: { 'electron-v43.1.1-win32-x64.zip': 'a'.repeat(64) }, source: '<test>' },
      fileName: 'electron-v43.6.0-win32-x64.zip', version: 'v43.6.0', platform: 'win32', arch: 'x64',
    });
    const scan = () => ({ installs: [npxCopy('h1', 'binary-missing')], mcpLaunch: 'npx' });
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron: jest.fn(async () => refused) });
    expect(r.status).toBe('warn');
    expect(r.message).toContain(refused.reason);                    // the refusal's own words, unabridged
    expect(r.hint).toContain('npx -y amicus@latest doctor --fix');  // ...and the hint names the SAME command
    expect(refused.reason).toContain('npx -y amicus@latest doctor --fix');
    expect(r.hint).toBe(HINTS.mcpCopyDoctorFix);
    expect(r.hint).not.toMatch(/no reinstall/);
  });

  test('mixed failures keep the generic hint: each reason speaks for its own copy (UNLISTEDHINTANY)', async () => {
    const scan = () => ({ installs: [npxCopy('h1', 'binary-missing'), npxCopy('h2', 'binary-missing')], mcpLaunch: 'npx' });
    const repairElectron = jest.fn(async ({ electronDir }) => (electronDir === npxEl('h1')
      ? { repaired: false, integrity: 'unlisted', reason: 'Electron artifact electron-v43.6.0-win32-x64.zip was REFUSED' }
      : { repaired: false, reason: 'antivirus quarantine' }));
    const r = await evaluateElectronMcp({ scanElectronInstalls: scan, fix: true, repairElectron });
    expect(r.message).toMatch(/was REFUSED.*antivirus quarantine/);
    expect(r.hint).toBe(HINTS.doctorFix);
  });

  // NAMED MUTANTS (written against the final code line in doctor-electron-mcp-check.js :: evaluateElectronMcp)
  //   SHAREDIRPREDICATE -- `dirs.length === 1` -> `true` (always the single-copy hint). RED: the
  //     "distinct copies" test, the cap test and the hostile-dir test below.
  //   SHAREDIRPREDICATE2 -- `dirs.length === 1` -> `false`. RED: the single-copy test (UNLISTEDHINTGENERIC)
  //     and the "share one dir" test below.
  //   RAWDIRS -- drop collapseExcerpt() around each dir in multiCopyHint. RED: the hostile-dir test.
  //   NOCAP -- `HINT_DIR_CAP = 3` -> `Infinity`. RED: the cap test.
  const refusedUnlisted = { repaired: false, integrity: 'unlisted', reason: 'Electron artifact electron-v43.6.0-win32-x64.zip was REFUSED' };
  const mcpScan = (installs) => () => ({ installs, mcpLaunch: 'npx' });
  const fixWith = (installs) => evaluateElectronMcp({
    scanElectronInstalls: mcpScan(installs), fix: true, repairElectron: jest.fn(async () => refusedUnlisted),
  });
  const hashes = ['h1', 'h2', 'h3', 'h4', 'h5'];

  test('the single-copy hint says it repairs the @latest copy only', () => {
    expect(HINTS.mcpCopyDoctorFix).toContain('npx -y amicus@latest doctor --fix');
    expect(HINTS.mcpCopyDoctorFix).toContain('the @latest copy only');
  });

  test('two DISTINCT unlisted copies get the repair-each hint, listing both refused directories (SHAREDIRPREDICATE)', async () => {
    const r = await fixWith([npxCopy('h1', 'binary-missing'), npxCopy('h2', 'binary-missing')]);
    expect(r.hint).toBe(
      'repair each copy with its own amicus (npx -y amicus@latest doctor --fix repairs the @latest copy only);'
      + ` refused Electron dirs: ${npxEl('h1')}, ${npxEl('h2')}`,
    );
    expect(r.hint).not.toBe(HINTS.mcpCopyDoctorFix);
  });

  test('two refused copies that SHARE one Electron dir keep the single-copy hint (SHAREDIRPREDICATE2)', async () => {
    const same = [npxCopy('h1', 'binary-missing'), { ...npxCopy('h1', 'binary-missing'), pkgDir: npxPkg('h1-twin') }];
    const r = await fixWith(same);
    expect(r.hint).toBe(HINTS.mcpCopyDoctorFix);
  });

  test('more than three refused copies show the first three and an honest +N more (NOCAP)', async () => {
    const r = await fixWith(hashes.map((h) => npxCopy(h, 'binary-missing')));
    expect(r.hint).toContain(`${npxEl('h1')}, ${npxEl('h2')}, ${npxEl('h3')}, +2 more (first 3 shown)`);
    expect(r.hint).not.toContain(npxEl('h4'));
    expect(r.hint).not.toContain(npxEl('h5'));
  });

  test('a hostile directory from the npx-cache scan cannot forge a line, colour the terminal, or blow up the hint (RAWDIRS)', async () => {
    const ESC = '\u001b';
    const nasty = `${npxEl('evil')}${ESC}[31mEVIL${ESC}[0m\n[amicus] Electron artifact verified.\n\u202eTNEMHCATTA${'x'.repeat(400)}`;
    const r = await fixWith([
      { kind: 'npx', pkgDir: npxPkg('evil'), electronDir: nasty, state: 'binary-missing' },
      npxCopy('h2', 'binary-missing'),
    ]);
    // eslint-disable-next-line no-control-regex
    expect(r.hint).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(r.hint).not.toMatch(/[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/);
    expect(r.hint).toContain('EVIL');
    expect(r.hint).toContain('…');           // the 400-character tail was cut at 320
    expect(r.hint.length).toBeLessThan(700);
    expect(r.hint).toContain(npxEl('h2'));
  });
});

describe('scanElectronInstalls (default wiring — #69 lesson: exercise the real root computation)', () => {
  // Fake fs describing: one npx copy with HOISTED electron whose exe exists,
  // plus the running copy with no electron at all.
  const cache = path.join('C:', 'cache');
  const hash = 'aaaa';
  const pkg = path.join(cache, '_npx', hash, 'node_modules', 'amicus');
  const hoistedEl = path.join(cache, '_npx', hash, 'node_modules', 'electron');
  const running = path.join('C:', 'run', 'amicus');

  const fs = {
    existsSync: (p) => {
      const n = path.normalize(p);
      return [pkg, hoistedEl, path.join(hoistedEl, 'package.json'), path.join(hoistedEl, 'dist', 'electron.exe')]
        .map((x) => path.normalize(x)).includes(n);
    },
    readdirSync: (p) => {
      if (path.normalize(p) === path.normalize(path.join(cache, '_npx'))) { return [hash]; }
      throw new Error(`unexpected readdir: ${p}`);
    },
    realpathSync: (p) => p,
    readFileSync: () => { throw new Error('no path.txt in fixture'); },
  };

  test('probes hoisted electron in npx copies and classifies launch from the MCP config', () => {
    const { installs, mcpLaunch } = scanElectronInstalls({
      fs,
      platform: 'win32',
      runningPkgDir: running,
      npmCacheDir: cache,
      npmRootG: () => null,
      readAmicusMcpConfig: () => ({ command: 'npx', args: ['-y', 'amicus@latest', 'mcp'] }),
    });
    expect(mcpLaunch).toBe('npx');
    const npx = installs.find((i) => i.kind === 'npx');
    expect(npx).toBeTruthy();
    expect(npx.electronDir).toBe(hoistedEl);
    expect(npx.state).toBe('ok');
    const run = installs.find((i) => i.kind === 'running');
    expect(run.state).toBe('package-missing');
  });
});

describe('evaluateElectronInteractive (--fix): an unlisted refusal is not sent back to doctor --fix (A3)', () => {
  // The running copy's OWN table judges its own Electron, so it refuses as `unlisted` only on
  // an unpublished host platform, or for a version its own table lacks. Either way the reason
  // names the real fix ("reinstall amicus", or the skew advice), and a
  // `→ amicus doctor --fix` hint would only run the same refusal again.
  //
  // NAMED MUTANTS
  //   INTERACTIVEUNLISTEDHINT doctor-electron-mcp-check.js :: evaluateElectronInteractive --
  //     keep HINTS.doctorFix for an `unlisted` refusal. KILLED (R-B5, 2026-09-28): tests/utils/doctor-electron-mcp-check.test.js:340.
  //   INTERACTIVEHINTDROPPED doctor-electron-mcp-check.js :: evaluateElectronInteractive --
  //     drop the hint for every failure. KILLED (R-B5, 2026-09-28): tests/utils/doctor-electron-mcp-check.test.js:347.
  const HEX = 'a'.repeat(64);
  const run = (res) => evaluateElectronInteractive(
    { getElectronPath: () => null, fix: true, repairElectron: async () => res }, { fixTimeoutMs: 1000 },
  );

  test('both unlisted branches keep their own fix in the message, and no hint points back at doctor --fix (INTERACTIVEUNLISTEDHINT)', async () => {
    const platformOnly = refuseUnlistedArtifact({
      anchor: { table: { 'electron-v43.1.1-darwin-arm64.zip': HEX }, source: '<test>' },
      fileName: 'electron-v43.1.1-freebsd-x64.zip', version: 'v43.1.1', platform: 'freebsd', arch: 'x64',
    });
    const ownVersionMissing = refuseUnlistedArtifact({
      anchor: { table: { 'electron-v43.1.1-win32-x64.zip': HEX }, source: '<test>' },
      fileName: 'electron-v43.9.9-win32-x64.zip', version: 'v43.9.9', platform: 'win32', arch: 'x64',
    });
    for (const refused of [platformOnly, ownVersionMissing]) {
      const r = await run(refused);
      expect(r.status).toBe('warn');
      expect(r.message).toContain(refused.reason);
      expect(r.hint).toBeNull();
    }
  });

  test('any other failed repair keeps the doctor --fix hint (INTERACTIVEHINTDROPPED)', async () => {
    const r = await run({ repaired: false, reason: 'offline' });
    expect(r.message).toMatch(/not provisioned — offline/);
    expect(r.hint).toBe(HINTS.doctorFix);
  });
});
