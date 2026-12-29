'use strict';

/**
 * @module utils/user-notes-path
 * Where the user's own notes about models live (issue 380): beside the council ledger, outside every folder an
 * install or upgrade writes to. amicus moves an old notes file here once and never writes to it again.
 */
const path = require('path');
const { getConfigDir } = require('./config');

/** @returns {string} */
function userNotesPath() { return path.join(getConfigDir(), 'model-notes.md'); }

module.exports = { userNotesPath };
