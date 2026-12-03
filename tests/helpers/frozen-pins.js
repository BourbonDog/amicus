// tests/helpers/frozen-pins.js
'use strict';

/**
 * The b803a2a pins document (tests/fixtures/curated-pins-b803a2a.json) as a
 * stand-in for the shipped pins, so a test about routing or council benches
 * does not move when the owner refreshes src/utils/curated-pins.json.
 */
const fs = require('fs');
const path = require('path');

const FROZEN_PATH = path.resolve(__dirname, '../fixtures/curated-pins-b803a2a.json');
const REAL_PINS_MODULE = path.resolve(__dirname, '../../src/utils/curated-pins');

/** @returns {object} a fresh deep copy of the frozen pins document ({pins, retired, notable}) */
function frozenPinsDoc() { return JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8')); }

/**
 * Make every later `require('…/curated-pins').loadCuratedPins()` return the
 * frozen document. Call AFTER `jest.resetModules()` and BEFORE requiring the
 * module under test.
 * @param {object} jestObj the calling test file's `jest`
 */
function useFrozenPins(jestObj) {
  const real = jestObj.requireActual(REAL_PINS_MODULE);
  jestObj.doMock(REAL_PINS_MODULE, () => ({ ...real, loadCuratedPins: () => frozenPinsDoc() }));
}

module.exports = { frozenPinsDoc, useFrozenPins, FROZEN_PATH };
