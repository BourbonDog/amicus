/**
 * The resolver's per-call memo (utils/fence-resolver.js, contract point 5).
 *
 * One reader call (`amicus list`, one status poll, one Workspace run list) can ask the resolver about
 * the same directories hundreds of times: every pointer's run dir sits in the same project, every leg
 * of a wave in the same sessions dir. withFenceMemo(fn) gives every resolver call made while fn runs,
 * synchronously or across its awaits, ONE memo of lstat, readlink, listing and trusted-root answers;
 * the memo is dropped when fn returns, so a second call sees the tree as it is then. A resolver call
 * outside any withFenceMemo remembers nothing. Leaf module: node's async_hooks only.
 */
'use strict';

const { AsyncLocalStorage } = require('async_hooks');

const store = new AsyncLocalStorage();

/** @returns {{lstat: Map, readlink: Map, list: Map, real: Map}} an empty memo */
function createFenceMemo() {
  return { lstat: new Map(), readlink: new Map(), list: new Map(), real: new Map() };
}

/**
 * Run `fn` with one memo for every resolver call it makes; a call nested in another keeps the outer
 * call's memo (it is part of the same reader call).
 * @template T
 * @param {() => T} fn
 * @returns {T}
 */
function withFenceMemo(fn) {
  return store.getStore() ? fn() : store.run(createFenceMemo(), fn);
}

/** The memo of the reader call in progress, or null outside withFenceMemo. */
function currentFenceMemo() {
  return store.getStore() || null;
}

module.exports = { withFenceMemo, currentFenceMemo, createFenceMemo };
