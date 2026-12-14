/**
 * The lines engine preparation says (BACKLOG B-CL-32 (a), B-ENG-10 (a)), split out of engine-prepare.js to keep that file under the 300-line gate.
 *
 * engine-prepare.js re-exports LINES; callers add the `Notice: ` prefix. START per folder installed into, WAIT once
 * while blocked, DONE or a failure line. FAILED says the engine will install its plugin itself, which is true only when
 * the folder fails the engine's own skip test (engine-prepare-folder.js :: isFolderPrepared). When the folder passes it
 * (a preparation stopped half-way: an older package-lock.json beside a partial node_modules), the engine will not
 * install there, so engine-prepare.js :: fail says UNFINISHED instead, and engine-prepare.js :: skip gives SKIPPED that
 * folder as its third argument.
 */
'use strict';

const NOT_FINISHED = (folder) => `${folder} is not finished, and the engine will not install its plugin there itself; run amicus doctor --fix to try again.`;

const LINES = Object.freeze({ // no `Notice: ` prefix: callers add it
  START: (folder) => `Preparing the engine (one time): installing its plugin package into ${folder}.`,
  WAIT: (folder) => `Waiting for another amicus to finish preparing the engine (${folder}).`,
  DONE: (seconds) => `Engine prepared in ${seconds} s.`,
  FAILED: (cause) => `Could not prepare the engine (${cause}). The engine will install its plugin itself, so its first request may wait about a minute.`,
  UNFINISHED: (cause, folder) => `Could not prepare the engine (${cause}). ${NOT_FINISHED(folder)}`,
  SKIPPED: (when, cause, unfinished) => (unfinished
    ? `The engine is not prepared (last attempt failed ${when}: ${cause}); ${NOT_FINISHED(unfinished)}`
    : `The engine is not prepared (last attempt failed ${when}: ${cause}); run amicus doctor --fix to try again.`),
});

module.exports = { LINES };
