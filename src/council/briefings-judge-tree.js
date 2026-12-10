/**
 * @module council/briefings-judge-tree
 * #307 step 4, Task 6: the first part of the Stage-2 review bundle when the judges read the copy.
 *
 * A judge launched with read tools on the run's copy (run-stage2.js, judge-tree.js :: judgesReadNow)
 * gets `JUDGE_TREE_PREAMBLE` in place of briefings-stage2.js's `JUDGE_NO_TOOLS_PREAMBLE`; every other
 * byte of the bundle is the same. It names the three tools the judge agent has (judge-tree.js ::
 * judgeToolIds), asks for a check before agreeing with a major or blocker finding, says that a claim
 * the material at the end already settles (a diff that shows the change) needs no file (#307 council
 * r2), and that a claim checkable from neither the material nor the copy is unverifiable: a file
 * missing from the copy is not proof. The debate legs' preamble has no such exemption: their message
 * holds only the claim, the dispute reasons and the raiser's response, and a raiser's quoted code is
 * no check (council r2 fix round 1, B-I1). Kept in its own module because
 * briefings-stage2.js stands near the 300-line gate. Pure: a constant, no I/O.
 */
'use strict';

const JUDGE_TREE_PREAMBLE = 'Your working folder is a copy of the project under review. You may open files in it with read, glob and grep to check a claim, and you have no other tools. Before you agree with a finding rated major or blocker, open the code it depends on, unless the material the reviewers were given, when it is included at the end, settles the claim (a diff that shows the change, for example): a claim the material settles needs no file. If you can check a claim neither from that material nor in the copy, because the file is not in the copy or you could not open it, vote unverifiable; a file missing from the copy is not proof that it does not exist. When you have finished checking, write your answer, beginning with A1:';

/** Task 8: the debate legs' version. A defence or re-vote leg reads the same copy; its answer is the JSON block the contract names. */
const DEBATE_TREE_PREAMBLE = 'Your working folder is a copy of the project under review. You may open files in it with read, glob and grep to check a claim, and you have no other tools. If you cannot check a claim, say so in your reason; a file missing from the copy is not proof that it does not exist. When you have finished checking, answer with the JSON block.';

module.exports = { JUDGE_TREE_PREAMBLE, DEBATE_TREE_PREAMBLE };
