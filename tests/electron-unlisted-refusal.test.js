// tests/electron-unlisted-refusal.test.js
'use strict';

/**
 * D-02 (B-SEC-7): a checksums.json that EXISTS but lists no sha256 for the
 * requested Electron artifact is REFUSED as "unlisted". Only a package with NO
 * table at all keeps the legacy extract-and-mark
 * (tests/electron-unverified-mark.test.js pins that half).
 *
 * Until D-02, `expectedDigest` returned the same null for both cases and
 * `verifyArtifactBytes` allowed both. A present but silent table is what a copy
 * installed with a DIFFERENT Electron looks like (`doctor --fix` scans npx
 * caches, and npm resolves the newest `^43` release at each install). It is also
 * what a planted version looks like, and with natural skew nothing needs
 * planting: a file planted in the Electron download cache for the skewed version
 * was extracted into the copy the MCP launches.
 *
 * Every describe below carries its own NAMED MUTANTS. No test touches the
 * network: every repairElectron call injects downloadArtifact, runs cacheOnly, or
 * refuses first.
 */

const os = require('os');
const path = require('path');

const { refuseUnlistedArtifact } = require('../src/sidecar/electron-refuse');
const { resolveAnchor } = require('../src/sidecar/electron-trust');

const fs = require('fs');

const ei = require('../src/sidecar/electron-install');
const { controlledProvision } = require('../src/sidecar/electron-provision');
const { repairFromCache } = require('../src/sidecar/electron-repair-cache');
const { fakeElectronDir, seedElectronAnchor, ZIP_BODY, ZIP_SHA256 } = require('./helpers/fake-electron-dir');

const HEX = 'a'.repeat(64);
const POISON = 'POISONED-BYTES';
const SKEW = '43.6.0';
const SKEW_ZIP = `electron-v${SKEW}-win32-x64.zip`;
// F5: what an attacker-written string can smuggle into a terminal line, and how to catch it.
const ESC = '\u001b';
const FORGED_LINE = '[amicus] Electron artifact verified. Nothing further is required.';
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;
const NASTY = `${ESC}[31mEVIL${ESC}[0m\n${FORGED_LINE}\n\u202eTNEMHCATTA`;

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** A zip at <root>/<sha>/<name>, the @electron/get cache layout. */
function writeZip({ body = ZIP_BODY, name = 'electron-v43.1.1-win32-x64.zip' } = {}) {
  const shaDir = path.join(mkTmp('amicus-zip-'), 'a'.repeat(16));
  fs.mkdirSync(shaDir, { recursive: true });
  const zip = path.join(shaDir, name);
  fs.writeFileSync(zip, body);
  return zip;
}

/** The doctor --fix shape: a SCANNED copy installed with Electron 43.6.0, whose own
 *  (untrusted) table vouches for its own bytes, and a running amicus on 43.1.1. */
function skewedCopy(body = ZIP_BODY) {
  const made = fakeElectronDir({ withExe: false, platform: 'win32', version: SKEW, body });
  const self = seedElectronAnchor(mkTmp('amicus-self-'), { version: '43.1.1' });
  return { ...made, self };
}

let stderr;
let stderrSpy;
let savedHatch;
beforeEach(() => {
  stderr = [];
  stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation((chunk) => { stderr.push(String(chunk)); return true; });
  savedHatch = process.env.AMICUS_ALLOW_UNVERIFIED_ELECTRON;
  delete process.env.AMICUS_ALLOW_UNVERIFIED_ELECTRON;
});
afterEach(() => {
  stderrSpy.mockRestore();
  if (savedHatch === undefined) { delete process.env.AMICUS_ALLOW_UNVERIFIED_ELECTRON; } else { process.env.AMICUS_ALLOW_UNVERIFIED_ELECTRON = savedHatch; }
});

describe('D-02: the unlisted refusal names the version, the table and the fix', () => {
  // NAMED MUTANTS
  //   RAWTABLEPATH electron-refuse.js :: refuseUnlistedArtifact -- drop the
  //     collapseExcerpt() around `anchor.source`. RED: the third test below.
  //   RAWNAMEVERSION electron-refuse.js :: refuseUnlistedArtifact -- drop the
  //     collapseExcerpt() around `fileName` and `version`.
  //     KILLED (R-B3, 2026-09-28): tests/electron-unlisted-refusal.test.js:161, `expect(l).not.toMatch(CONTROL_CHARS)`.
  const SOURCE = path.join(os.tmpdir(), 'electron', 'checksums.json');

  /** Call the refusal with a collecting log. */
  function refuse({ table, source = SOURCE, fileName, version, platform = 'win32', arch = 'x64' }) {
    const lines = [];
    const out = refuseUnlistedArtifact({
      anchor: { table, source }, fileName, version, platform, arch, log: (m) => lines.push(String(m)),
    });
    return { out, lines };
  }

  test('a table for ANOTHER version names both versions and the repair-that-copy fix', () => {
    const { out, lines } = refuse({
      table: { 'electron-v43.1.1-win32-x64.zip': HEX, 'electron-v43.1.1-darwin-arm64.zip': HEX },
      fileName: 'electron-v43.6.0-win32-x64.zip',
      version: 'v43.6.0',
    });
    expect(out).toMatchObject({ repaired: false, integrity: 'unlisted' });
    expect(out.reason).toBe(
      'Electron artifact electron-v43.6.0-win32-x64.zip was REFUSED: the checksums.json amicus trusts covers'
      + ' Electron v43.1.1, not v43.6.0, so nothing was downloaded or extracted. Repair that copy with its own'
      + ' amicus (for the copy the MCP launches: npx -y amicus@latest doctor --fix); if it is this amicus\'s'
      + ' own Electron, reinstall amicus.',
    );
    expect(lines[0]).toBe('[amicus] Electron artifact REFUSED (no published sha256): electron-v43.6.0-win32-x64.zip');
    expect(lines[1]).toBe(`[amicus]   ${SOURCE}`);
    const text = lines.join('\n');
    expect(text).toMatch(/and so does a planted version/);
    expect(text).toMatch(/AMICUS_ALLOW_UNVERIFIED_ELECTRON=1 BEFORE provisioning again/);
    expect(lines[lines.length - 1]).toBe('[amicus] Headless runs and the council work without the GUI.');
  });

  // Every table SHAPE that reaches the `covered` branch must get the same, true words
  // (the prefix test in refuseUnlistedArtifact cannot tell them apart; B-SEC-10 is a
  // separate row and is NOT fixed here, so the sentence must not depend on the shape).
  const COVERED_WHAT = 'the checksums.json amicus trusts has no valid win32-x64 entry for Electron v43.1.1';
  const COVERED_FIX = 'That build could not be verified. If this platform is supported, the table is damaged or incomplete: reinstall amicus.';
  test.each([
    ['another platform listed, this one absent or dropped as malformed', { 'electron-v43.1.1-darwin-arm64.zip': HEX }],
    ['only a prerelease key satisfies the prefix test (B-SEC-10)', { 'electron-v43.1.1-beta.1-win32-x64.zip': HEX }],
    ['a sibling asset for this platform, the main row absent', { 'electron-v43.1.1-win32-x64-symbols.zip': HEX }],
  ])('a table that covers the version but has no valid entry says only that: %s', (_label, table) => {
    const { out, lines } = refuse({ table, fileName: 'electron-v43.1.1-win32-x64.zip', version: 'v43.1.1' });
    expect(out).toMatchObject({ repaired: false, integrity: 'unlisted' });
    expect(out.reason).toBe(
      'Electron artifact electron-v43.1.1-win32-x64.zip was REFUSED: ' + COVERED_WHAT
      + ', so nothing was downloaded or extracted. ' + COVERED_FIX,
    );
    expect(out.reason).not.toMatch(/publishes no build|lists Electron/);
    expect(lines).toContain(`[amicus]   ${COVERED_WHAT}.`);
    expect(lines).toContain(`[amicus] ${COVERED_FIX}`);
    const text = lines.join('\n');
    expect(text).not.toMatch(/doctor --fix/);
    expect(text).not.toMatch(/AMICUS_ALLOW_UNVERIFIED_ELECTRON/);
  });

  test('an unpublished host platform gets the same words, naming its own platform-arch', () => {
    const { out } = refuse({
      table: { 'electron-v43.1.1-darwin-arm64.zip': HEX },
      fileName: 'electron-v43.1.1-freebsd-x64.zip', version: 'v43.1.1', platform: 'freebsd',
    });
    expect(out.reason).toMatch(/has no valid freebsd-x64 entry for Electron v43\.1\.1, so nothing was downloaded or extracted\./);
    expect(out.reason).toContain(COVERED_FIX);
  });

  test('a row with a malformed digest is dropped by the REAL table reader, and the refusal says the same words (READERKEEPSMALFORMED)', () => {
    const HEXFILE = {
      'electron-v43.1.1-darwin-arm64.zip': HEX,
      'electron-v43.1.1-win32-x64.zip': 'NOTHEX',
    };
    const fakeFs = { readFileSync: () => JSON.stringify(HEXFILE) };
    const anchor = resolveAnchor({ selfElectronDir: '/self/electron', electronDir: null, fs: fakeFs });
    expect(anchor).not.toBeNull();
    expect(anchor.table['electron-v43.1.1-win32-x64.zip']).toBeUndefined(); // dropped by readChecksumTable
    const lines = [];
    const out = refuseUnlistedArtifact({
      anchor, fileName: 'electron-v43.1.1-win32-x64.zip', version: 'v43.1.1', platform: 'win32', arch: 'x64', log: (l) => lines.push(l),
    });
    expect(out.reason).toBe(
      'Electron artifact electron-v43.1.1-win32-x64.zip was REFUSED: ' + COVERED_WHAT
      + ', so nothing was downloaded or extracted. ' + COVERED_FIX,
    );
  });

  test('the covered branch cannot forge a line either: a hostile version is sanitized in the new sentence (RAWCOVEREDWHAT)', () => {
    const version = `v${NASTY}`;
    const { out, lines } = refuse({
      table: { [`electron-${version}-darwin-arm64.zip`]: HEX },
      fileName: `electron-${version}-win32-x64.zip`, version,
    });
    expect(out.reason).toMatch(/has no valid win32-x64 entry for Electron/); // the covered branch WAS reached
    const physical = lines.join('\n').split('\n');
    for (const l of physical) {
      expect(l).not.toMatch(CONTROL_CHARS);
      expect(l).not.toMatch(BIDI_CONTROLS);
    }
    expect(physical.some((l) => l.startsWith(FORGED_LINE))).toBe(false);
    expect(out.reason).not.toMatch(CONTROL_CHARS);
    expect(out.reason).not.toMatch(BIDI_CONTROLS);
    expect(out.reason).toContain('EVIL');
  });

  test('the table path cannot forge an [amicus] line, colour the terminal, or reverse the sentence (RAWTABLEPATH)', () => {
    const { out, lines } = refuse({
      table: { 'electron-v43.1.1-win32-x64.zip': HEX },
      source: path.join(os.tmpdir(), NASTY, 'checksums.json'),
      fileName: 'electron-v43.6.0-win32-x64.zip',
      version: 'v43.6.0',
    });
    for (const l of lines) {
      expect(l).not.toMatch(CONTROL_CHARS);
      expect(l).not.toMatch(BIDI_CONTROLS);
    }
    expect(lines.some((l) => l.startsWith(FORGED_LINE))).toBe(false);
    expect(lines[1]).toContain('EVIL');           // ...and it still says where the table is
    expect(out.reason).not.toContain('\n');
  });

  test('the file name and the version cannot forge a line either, even for a caller that skips the name check (RAWNAMEVERSION)', () => {
    // repairElectron's `isSafeArtifactName` check runs first (the PRECHECKBEFORENAME test
    // below pins that order), so this is belt and braces: the words must not DEPEND on it.
    const { out, lines } = refuse({
      table: { 'electron-v43.1.1-win32-x64.zip': HEX },
      fileName: `electron-v${NASTY}-win32-x64.zip`,
      version: `v${NASTY}`,
    });
    const physical = lines.join('\n').split('\n');   // what a terminal shows, line by line
    for (const l of physical) {
      expect(l).not.toMatch(CONTROL_CHARS);
      expect(l).not.toMatch(BIDI_CONTROLS);
    }
    expect(physical.some((l) => l.startsWith(FORGED_LINE))).toBe(false);
    expect(out.reason).not.toMatch(CONTROL_CHARS);
    expect(out.reason).not.toMatch(BIDI_CONTROLS);
    expect(out.reason).toContain('EVIL');         // ...and it still names what was asked for
  });
});

describe('D-02: the refusal is WIRED before the lock, the cache and the network', () => {
  // The placement IS the property. A refusal inside the gate alone would come
  // AFTER the download, and ensureElectron clears its once-guard on every
  // failure, so every GUI launch would fetch ~100 MB and refuse it again: the
  // re-download loop the legacy allow exists to prevent.
  //
  // NAMED MUTANTS
  //   PRECHECKDROPPED electron-install.js :: repairElectron -- delete the
  //     `isUnlisted(...)` pre-check. RED: the first test below.
  //   HATCHIGNOREDPRECHECK electron-install.js :: repairElectron -- drop
  //     `&& !policy.allowUnverified` from the pre-check. RED: the second test below.
  test("a copy installed with a DIFFERENT Electron is refused against this amicus's table: nothing read, nothing downloaded (PRECHECKDROPPED)", async () => {
    const { dir, self } = skewedCopy(POISON);
    const acquireLock = jest.fn(() => ({ release: () => {} }));
    const cachedZip = jest.fn(() => null);
    const downloadArtifact = jest.fn(async () => writeZip({ body: POISON, name: SKEW_ZIP }));
    const extract = jest.fn();

    const res = await ei.repairElectron({
      electronDir: dir, platform: 'win32', arch: 'x64',   // NO version and NOT cacheOnly: the doctor --fix call
      deps: { selfElectronDir: self, acquireLock, cachedZip, downloadArtifact, extract, spawn: jest.fn() },
    });

    expect(acquireLock).not.toHaveBeenCalled();
    expect(cachedZip).not.toHaveBeenCalled();
    expect(downloadArtifact).not.toHaveBeenCalled();
    expect(extract).not.toHaveBeenCalled();
    expect(res).toMatchObject({ repaired: false, integrity: 'unlisted' });
    expect(res.reason).toMatch(/covers Electron v43\.1\.1, not v43\.6\.0/);
    expect(res.reason).toContain('npx -y amicus@latest doctor --fix');
    expect(stderr.join('')).toContain(`Electron artifact REFUSED (no published sha256): ${SKEW_ZIP}`);
  });

  test('with AMICUS_ALLOW_UNVERIFIED_ELECTRON=1 the skewed copy is repaired and MARKED unverified (HATCHIGNOREDPRECHECK)', async () => {
    process.env.AMICUS_ALLOW_UNVERIFIED_ELECTRON = '1';
    const { dir, exeName, self } = skewedCopy();
    const extract = jest.fn(async (_bytes, opts) => { fs.writeFileSync(path.join(opts.dir, exeName), 'MZextracted'); });

    const res = await ei.repairElectron({
      cacheOnly: true, electronDir: dir, platform: 'win32', arch: 'x64',
      deps: {
        selfElectronDir: self, acquireLock: () => ({ release: () => {} }), extract, spawn: jest.fn(),
        cachedZip: () => writeZip({ name: SKEW_ZIP }),
      },
    });

    expect(extract).toHaveBeenCalledTimes(1);
    expect(res.repaired).toBe(true);
    expect(res.unverified).toBe(true);
  });
});

describe('D-02: the name check runs BEFORE the unlisted pre-check (F5 ordering)', () => {
  // repairElectron refuses an unsafe artifact name before it resolves the anchor or runs
  // the D-02 pre-check, so a planted package.json version never reaches the unlisted
  // refusal's words. The unsafe-name tests in tests/electron-artifact-custody.test.js
  // (NAMEUNCHECKED) and tests/electron-refusal-sanitize.test.js cannot see that order:
  // their fixture seeds a checksums.json row for the planted name and turns rung 1 off,
  // so `isUnlisted` is false and the pre-check never fires. Here the RUNNING amicus's
  // table (rung 1, the doctor --fix shape) has no row for it, so a moved pre-check WOULD.
  //
  // NAMED MUTANT
  //   PRECHECKBEFORENAME electron-install.js :: repairElectron -- move `policy`, `anchor`
  //     and the D-02 pre-check above the `isSafeArtifactName` check.
  //     KILLED (R-B3, 2026-09-28): tests/electron-unlisted-refusal.test.js:253, the 'unsafe-name' toMatchObject; both older unsafe-name suites stay GREEN under it.
  test('a planted version that climbs, colours and forges a line is refused as unsafe-name, never echoed as unlisted (PRECHECKBEFORENAME)', async () => {
    const planted = `43.6.0/../../${ESC}[31mEVIL${ESC}[0m\n${FORGED_LINE}`;
    const { dir } = fakeElectronDir({ withExe: false, platform: 'win32', version: planted });
    const self = seedElectronAnchor(mkTmp('amicus-self-'), { version: '43.1.1' });   // no row for the planted name
    const leaves = {
      acquireLock: jest.fn(() => ({ release: () => {} })),
      cachedZip: jest.fn(() => null),
      downloadArtifact: jest.fn(async () => { throw new Error('network is forbidden in this test'); }),
      extract: jest.fn(),
      spawn: jest.fn(),
    };

    const res = await ei.repairElectron({
      cacheOnly: true, electronDir: dir, platform: 'win32', arch: 'x64',   // NO version: read from the planted package.json
      deps: { selfElectronDir: self, ...leaves },
    });

    expect(res).toMatchObject({ repaired: false, integrity: 'unsafe-name' });
    const said = stderr.join('');
    expect(said).not.toContain('REFUSED (no published sha256)');
    for (const l of said.split('\n')) {
      expect(l).not.toMatch(CONTROL_CHARS);
      expect(l).not.toMatch(BIDI_CONTROLS);
    }
    expect(res.reason).not.toMatch(CONTROL_CHARS);
    for (const leaf of Object.values(leaves)) { expect(leaf).not.toHaveBeenCalled(); }
  });
});

describe('D-02: the GATE fails closed on its own, and the hatch accepts LOUDLY', () => {
  // repairElectron refuses an unlisted artifact before either route runs, so the
  // first two tests reach the gate directly: it is the invariant for any caller
  // that bypasses the pre-check. The third is the one place the hatch accepts
  // such bytes, and it must say so.
  //
  // NAMED MUTANTS
  //   UNLISTEDALLOWED electron-trust.js :: verifyArtifactBytes -- delete the
  //     `isUnlisted(...)` branch. RED: all three tests below.
  //   HATCHIGNOREDGATE electron-trust.js :: verifyArtifactBytes -- refuse even
  //     with the hatch set. RED: the third test below.
  const ZIP_NAME = 'electron-v43.1.1-win32-x64.zip';
  const UNLISTED = { table: { 'electron-v43.1.1-darwin-arm64.zip': ZIP_SHA256 }, source: '<test>' };

  test('a direct controlledProvision over an unlisted anchor never extracts what it downloaded (UNLISTEDALLOWED)', async () => {
    const extract = jest.fn();
    const out = await controlledProvision({
      electronDir: mkTmp('amicus-pkg-'), platform: 'win32', arch: 'x64', version: '43.1.1', anchor: UNLISTED,
      downloadArtifact: jest.fn(async () => writeZip()), extract, fs, env: {},
    });
    expect(extract).not.toHaveBeenCalled();
    expect(out.pinned).toBe(false);
    expect(out.refused).toMatchObject({ repaired: false, integrity: 'unlisted' });
  });

  test('a direct repairFromCache over an unlisted anchor refuses before extracting (UNLISTEDALLOWED)', async () => {
    const extract = jest.fn();
    const out = await repairFromCache({
      zip: writeZip(), fileName: ZIP_NAME, anchor: UNLISTED, policy: {},
      electronDir: mkTmp('amicus-pkg-'), platform: 'win32', arch: 'x64', version: '43.1.1', cacheOnly: true,
      extract, verifyOutcome: () => ({ repaired: true }), fs, env: {},
    });
    expect(extract).not.toHaveBeenCalled();
    expect(out).toMatchObject({ done: true, result: { repaired: false, integrity: 'unlisted' } });
  });

  test('with the hatch set, the skewed copy is accepted with a WARNING, not the legacy NOTE (HATCHIGNOREDGATE)', async () => {
    process.env.AMICUS_ALLOW_UNVERIFIED_ELECTRON = '1';
    const { dir, exeName, self } = skewedCopy();
    const extract = jest.fn(async (_bytes, opts) => { fs.writeFileSync(path.join(opts.dir, exeName), 'MZextracted'); });

    const res = await ei.repairElectron({
      cacheOnly: true, electronDir: dir, platform: 'win32', arch: 'x64',
      deps: {
        selfElectronDir: self, acquireLock: () => ({ release: () => {} }), extract, spawn: jest.fn(),
        cachedZip: () => writeZip({ name: SKEW_ZIP }),
      },
    });

    expect(res).toMatchObject({ repaired: true, unverified: true });
    const text = stderr.join('');
    expect(text).toContain(`AMICUS_ALLOW_UNVERIFIED_ELECTRON=1 — accepting ${SKEW_ZIP} although`);
    expect(text).not.toMatch(/so its bytes could not be verified/);
  });
});

describe('F5: the gate and the download route cannot forge a line either, whatever name they are handed (A1/D2)', () => {
  // repairElectron validates the artifact name before either route runs (PRECHECKBEFORENAME
  // above), so in production every name here is plain. But the gate is the invariant for any
  // OTHER caller, so its own lines, and the download route's twins, must not depend on it.
  //
  // NAMED MUTANTS (each drops ONE collapseExcerpt() around `fileName`)
  //   GATEWARNRAW      electron-trust.js :: verifyArtifactBytes, the unlisted hatch WARNING.
  //     KILLED (R-B5, 2026-09-28): tests/electron-unlisted-refusal.test.js:364, in its own row only.
  //   GATENOTERAW      electron-trust.js :: verifyArtifactBytes, the no-digest NOTE.
  //     KILLED (R-B5, 2026-09-28): tests/electron-unlisted-refusal.test.js:364, in its own row and the "download, no table" row.
  //   GATEMISMATCHRAW  electron-trust.js :: verifyArtifactBytes, the mismatch hatch WARNING.
  //     KILLED (R-B5, 2026-09-28): tests/electron-unlisted-refusal.test.js:364, in its own row only.
  //   PROVISIONWARNRAW electron-provision.js :: controlledProvision, the dropped-pin WARNING.
  //     KILLED (R-B5, 2026-09-28): tests/electron-unlisted-refusal.test.js:364, in its own row only.
  //   PROVISIONNOTERAW electron-provision.js :: controlledProvision, the unpinned NOTE.
  //     KILLED (R-B5, 2026-09-28): tests/electron-unlisted-refusal.test.js:364, in its own row only.
  const { verifyArtifactBytes } = require('../src/sidecar/electron-trust');
  const NAME = `electron-v${NASTY}-win32-x64.zip`;
  const HATCH = { allowUnverified: true };
  const gate = (anchor, policy) => async (log) => {
    verifyArtifactBytes({ bytes: Buffer.from(ZIP_BODY), anchor, fileName: NAME, policy, log });
  };
  const download = (anchor, policy) => async (log) => {
    await controlledProvision({
      electronDir: mkTmp('amicus-pkg-'), platform: 'win32', arch: 'x64', version: `v${NASTY}`, anchor, policy,
      downloadArtifact: jest.fn(async () => writeZip()), extract: jest.fn(), fs, env: {}, log,
    });
  };
  test.each([
    ['gate, unlisted under the hatch (GATEWARNRAW)',
      gate({ table: { 'electron-v43.1.1-darwin-arm64.zip': ZIP_SHA256 }, source: '<test>' }, HATCH), /accepting[\s\S]*although/],
    ['gate, no table (GATENOTERAW)', gate(null, {}), /no published sha256 for[\s\S]*could not be verified/],
    ['gate, mismatch under the hatch (GATEMISMATCHRAW)',
      gate({ table: { [NAME]: 'b'.repeat(64) }, source: '<test>' }, HATCH), /accepting[\s\S]*even though/],
    ['download, pin dropped under the hatch (PROVISIONWARNRAW)',
      download({ table: { [NAME]: ZIP_SHA256 }, source: '<test>' }, HATCH), /sha256 pin for[\s\S]*comes from the mirror/],
    ['download, no table (PROVISIONNOTERAW)', download(null, {}), /no published sha256 for[\s\S]*so the download could not be pinned/],
  ])('%s', async (_title, run, site) => {
    const lines = [];
    await run((m) => lines.push(String(m)));
    expect(lines.join('\n')).toMatch(site);                // the row reached the line it is about
    const physical = lines.join('\n').split('\n');          // what a terminal shows, line by line
    for (const l of physical) {
      expect(l).not.toMatch(CONTROL_CHARS);
      expect(l).not.toMatch(BIDI_CONTROLS);
    }
    expect(physical.some((l) => l.startsWith(FORGED_LINE))).toBe(false);
  });
});

describe('D-02 x D-03: a refused re-provision is never promised a path.txt rewrite (D3)', () => {
  // ensureElectron announces a refused path.txt BEFORE it provisions. On a copy whose version
  // this amicus's table does not list, the provision is refused too (D-02, before the lock), so
  // nothing is promoted and path.txt is never rewritten: the NOTE may not promise that it is.
  //
  // NAMED MUTANT
  //   NOTEPROMISES electron-ensure.js :: ensureElectron -- restore the unconditional
  //     "re-provisioning Electron below rewrites path.txt." KILLED (R-B5, 2026-09-28): tests/electron-unlisted-refusal.test.js:412 (ensure and smoke stay GREEN).
  test('a tampered path.txt on a skewed copy: the repair refuses, path.txt is untouched, and nothing promised otherwise (NOTEPROMISES)', async () => {
    const ee = require('../src/sidecar/electron-ensure');
    ee._resetEnsureElectron();
    const { dir, self } = skewedCopy();
    fs.writeFileSync(path.join(dir, 'path.txt'), '../SIBLING');
    fs.writeFileSync(path.join(dir, 'SIBLING'), 'NOT-ELECTRON');
    const leaves = {
      acquireLock: jest.fn(() => ({ release: () => {} })),
      cachedZip: jest.fn(() => null),
      downloadArtifact: jest.fn(async () => { throw new Error('network is forbidden in this test'); }),
      extract: jest.fn(),
      spawn: jest.fn(),
    };
    const lines = [];

    const out = await ee.ensureElectron({
      deps: {
        isElectronUsable: () => ei.isElectronUsable({ electronDir: dir, env: {}, platform: 'win32' }),
        resolveElectronBinary: () => ei.resolveElectronBinary({ electronDir: dir, env: {}, platform: 'win32' }),
        repairElectron: (opts) => ei.repairElectron({
          ...opts, electronDir: dir, platform: 'win32', arch: 'x64', deps: { selfElectronDir: self, ...leaves },
        }),
        logProgress: (m) => lines.push(String(m)),
      },
    });
    ee._resetEnsureElectron();

    expect(out.ok).toBe(false);
    expect(out.reason).toMatch(/was REFUSED: the checksums\.json amicus trusts covers Electron v43\.1\.1, not v43\.6\.0/);
    expect(fs.readFileSync(path.join(dir, 'path.txt'), 'utf8')).toBe('../SIBLING');   // nothing rewrote it
    for (const leaf of Object.values(leaves)) { expect(leaf).not.toHaveBeenCalled(); }
    const text = lines.join('\n');
    expect(text).toMatch(/path\.txt points outside its own directory/);
    expect(text).not.toMatch(/below rewrites path\.txt/);                  // the unconditional promise
    expect(text).toMatch(/a repair that succeeds rewrites path\.txt/);
  });
});
