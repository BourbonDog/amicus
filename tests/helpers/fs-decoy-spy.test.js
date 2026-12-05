'use strict';
/**
 * The observing harness judges itself (tests/helpers/fs-decoy-spy.js, the judge of every
 * tests/fence-observe-*.test.js row). A LOCAL decoy directory is reached through a planted link (a
 * junction on Windows), and a deliberately leaky reader goes through the link with each fs function
 * family the spy claims to observe; the spy must record the call and refuse it, although the call's text
 * never names the decoy (the physical location step). Looking AT the link (lstat, readlink) is not a
 * touch. The families it cannot observe are pinned here too, as gaps, and
 * tests/fence-fs-forms.test.js fails if production code uses one of them.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./temp-root'); // canonical temp roots (8.3 names expanded)
const { installDecoySpy, removeTree } = require('./fs-decoy-spy');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let decoy; let link;
beforeEach(() => {
  root = tempRoot('spy-self-');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(path.join(decoy, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(decoy, 'x.json'), '{"a":1}');
  fs.mkdirSync(path.join(root, 'proj'));
  link = path.join(root, 'proj', 'lnk');
  fs.symlinkSync(decoy, link, DIR_LINK);
});
afterEach(() => removeTree(root));

/** Run `leak` under a refusing spy watching the decoy; the spy's record and how the call ended. */
async function underSpy(leak, opts = {}) {
  const spy = installDecoySpy([decoy], opts);
  let threw = null;
  try { await leak(); } catch (e) { threw = e; } finally { spy.uninstall(); }
  return { touches: spy.touches, below: spy.below, reached: spy.reached, code: threw && threw.code };
}
const viaCallback = (fn) => new Promise((resolve, reject) => fn((err) => (err ? reject(err) : resolve())));

/** [family, a leaky read THROUGH the link (its text never names the decoy)] */
const OBSERVED = [
  ['sync', () => fs.readFileSync(path.join(link, 'x.json'))],
  ['sync, existsSync (answers false instead of throwing)', () => { if (fs.existsSync(path.join(link, 'x.json'))) { throw new Error('reached'); } }],
  ['callback', () => viaCallback((cb) => fs.readFile(path.join(link, 'x.json'), cb))],
  ['fs.promises', () => fs.promises.readFile(path.join(link, 'x.json'))],
  ["require('fs/promises')", () => require('fs/promises').readFile(path.join(link, 'x.json'))],
  ['a listing through the link', () => fs.readdirSync(link)],
  ['opendirSync (Dir)', () => fs.opendirSync(link).closeSync()],
  ['fs.promises.opendir (Dir)', async () => { const d = await fs.promises.opendir(link); await d.close(); }],
  ['createReadStream', () => new Promise((resolve, reject) => {
    const s = fs.createReadStream(path.join(link, 'x.json')); s.on('error', reject); s.on('data', () => {}); s.on('end', resolve);
  })],
  ['new fs.ReadStream (opens through fs.open)', () => new Promise((resolve, reject) => {
    const s = new fs.ReadStream(path.join(link, 'x.json')); s.on('error', reject); s.on('data', () => {}); s.on('end', resolve);
  })],
  ['createWriteStream', () => new Promise((resolve, reject) => {
    const s = fs.createWriteStream(path.join(link, 'w.txt')); s.on('error', reject); s.end('w', resolve);
  })],
  ['fs.watch', () => { fs.watch(link).close(); }],
  ['fs.watchFile', () => { fs.watchFile(path.join(link, 'x.json'), () => {}); fs.unwatchFile(path.join(link, 'x.json')); }],
  ['a write through the link', () => fs.writeFileSync(path.join(link, 'w.txt'), 'w')],
  ['a mkdir through the link', () => fs.mkdirSync(path.join(link, 'new'))],
  ['a delete through the link', () => fs.unlinkSync(path.join(link, 'x.json'))],
  ['a rename into the link', () => { fs.writeFileSync(path.join(root, 'proj', 'f'), 'f'); fs.renameSync(path.join(root, 'proj', 'f'), path.join(link, 'f')); }],
  ['realpathSync.native through the link', () => fs.realpathSync.native(path.join(link, 'sub'))],
  ['a URL argument', () => fs.readFileSync(require('url').pathToFileURL(path.join(link, 'x.json')))],
  ['a Buffer argument', () => fs.readFileSync(Buffer.from(path.join(link, 'x.json')))],
];

describe('every family the spy claims to observe: a read through a link into the decoy is recorded and refused', () => {
  test.each(OBSERVED)('%s', async (_family, leak) => {
    const before = fs.readdirSync(decoy).sort();
    const o = await underSpy(leak);
    expect(o.touches.length).toBeGreaterThan(0);
    expect(fs.readdirSync(decoy).sort()).toEqual(before); // refused, never forwarded
  });
});

describe('looking AT the link is not going through it', () => {
  test.each([
    ['lstat', () => fs.lstatSync(link)], ['readlink', () => fs.readlinkSync(link)],
    ['a listing of the link\'s parent', () => fs.readdirSync(path.dirname(link))],
  ])('%s', async (_what, look) => {
    expect((await underSpy(look)).touches).toEqual([]);
  });
  test('control: the same reader with the decoy named by its own text is caught by text alone', async () => {
    expect((await underSpy(() => fs.readFileSync(path.join(decoy, 'x.json')))).touches.length).toBeGreaterThan(0);
  });
});

describe('a followed link (textBelow): only lstat and readlink may name its own text', () => {
  test.each([
    ['readdir of the link itself', () => fs.readdirSync(link)], ['stat of the link itself', () => fs.statSync(link)],
    ['exists on the link itself', () => fs.existsSync(link)], ['open below the link', () => fs.readFileSync(path.join(link, 'x.json'))],
    ['mkdir below the link', () => fs.mkdirSync(path.join(link, 'n'))], ['realpath of the link itself', () => fs.realpathSync(link)],
    ['rm of the link itself', () => fs.rmSync(link, { recursive: false, force: true })], ['watch of the link itself', () => fs.watch(link).close()],
  ])('%s is flagged', async (_what, call) => {
    const o = await underSpy(call, { refuse: false, textBelow: [link] });
    expect(o.below.length).toBeGreaterThan(0);
  });
  test.each([['lstat', () => fs.lstatSync(link)], ['readlink', () => fs.readlinkSync(link)]])('%s of the link itself is allowed', async (_w, call) => {
    expect((await underSpy(call, { refuse: false, textBelow: [link] })).below).toEqual([]);
  });
});

describe('reach: the proof that an entry point got as far as the planted entry', () => {
  test.each([
    ['an lstat of the entry', () => fs.lstatSync(link), true], ['a listing of its parent', () => fs.readdirSync(path.dirname(link)), true],
    ['nothing at the entry (an early return)', () => fs.readdirSync(root), false],
  ])('%s', async (_what, call, reached) => {
    expect((await underSpy(call, { refuse: false, reach: [link] })).reached.length > 0).toBe(reached);
  });
});

describe('a function captured BEFORE the spy installs (destructured at module load)', () => {
  // Measured on Node 24 (Windows): a captured readFileSync still opens through the public fs.openSync,
  // which the spy wraps, so it is seen; every other captured function here reaches the binding without
  // a public fs call and is NOT seen (a gap). tests/fence-fs-forms.test.js fails if production code
  // under src/ or electron/ captures any fs function, so the gap cannot hide a production reader.
  const captured = {
    readFileSync: fs.readFileSync, writeFileSync: fs.writeFileSync, readdirSync: fs.readdirSync, statSync: fs.statSync,
    existsSync: fs.existsSync, mkdirSync: fs.mkdirSync, unlinkSync: fs.unlinkSync,
  };
  const calls = {
    readFileSync: (f) => f(path.join(link, 'x.json')), writeFileSync: (f) => f(path.join(link, 'w.txt'), 'w'),
    readdirSync: (f) => f(path.join(link, 'sub')), statSync: (f) => f(path.join(link, 'x.json')),
    existsSync: (f) => f(path.join(link, 'x.json')), mkdirSync: (f) => f(path.join(link, 'n')), unlinkSync: (f) => f(path.join(link, 'x.json')),
  };
  test('which captured functions the spy still sees', async () => {
    const seen = {};
    for (const [name, f] of Object.entries(captured)) { seen[name] = (await underSpy(() => calls[name](f))).touches.length > 0; }
    expect(seen).toEqual({ readFileSync: true, writeFileSync: false, readdirSync: false, statSync: false,
      existsSync: false, mkdirSync: false, unlinkSync: false });
  });
  test('require() of a JSON file below the link is seen (jest\'s loader opens it through fs.openSync)', async () => {
    expect((await underSpy(() => require(path.join(link, 'x.json')))).touches.length).toBeGreaterThan(0);
  });
});
