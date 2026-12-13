# 1. A ruling sits with the meta-orchestrator

- **Status:** accepted on 2026-12-11, before the build. Amended in practice on 2026-12-12 by the owner's leave, recorded under [What happened later](#what-happened-later).
- **Terms:** as in the [glossary](../../GLOSSARY.md). The process is [spec section 13](../spec.md#13-the-pipeline) and [`docs/pipeline.md`](../pipeline.md).

## Context

Every pull request is judged by the **reviewer**, a model from another vendor than the authors. Its **verdict** lists **findings**, and a blocking finding stops the merge. The **orchestrator** of the lane answers each verdict with a **triage**: `fix` sends a finding back to an author; `rebut` says it is wrong, outside the issue or moot; `defer` moves it to another issue. A rebuttal or a deferral is a claim that the merge may go ahead with the finding still standing, and someone has to decide whether that claim holds. That decision is a **ruling**.

Three parties could make it: the reviewer, the orchestrator that triaged, or a third session, the **meta-orchestrator**, which watches the lane and writes no code.

## Decision

A ruling is made by the meta-orchestrator, a separate session that did not write the triage. If it did write the triage, it stops. It rules under fixed rules ([spec 13.5](../spec.md#135-messages)):

- It rules freely on scope and mootness.
- It overrules a `correctness` finding on its merits only when a passing test of the reviewer's failure scenario is attached.
- It never overrules a `security` finding: that is fixed, or sent to the human.
- A ruling is handed to the reviewer as settled in the next run.
- Three rounds without a green check escalate to it, and two further rounds after its ruling escalate to the human.

## Why not the reviewer

Review by another vendor's model is strongest at what it was chosen for: finding the blind spots of the model that wrote the code. Ruling asks something else: whether a true finding belongs to this issue or to another, whether a rare input matters for this app, and what the spec, the other issues and earlier rulings already settle. The reviewer sees one review pack and no more. On the build machine its sandbox could not even open a file ([spec 19](../spec.md#19-changes-during-the-build), item 1). Asked to rule on its own findings, it would judge them against the same pack that produced them.

## Why not the orchestrator that triaged

A rebuttal is the orchestrator's own argument for merging its lane's pull request. If the same session ruled on it, the gate would be one party arguing and deciding: the check that a rebuttal holds would come from the session that wrote it. A second session, started fresh from its brief with the verdict, the triage and the code in front of it, is not committed to the triage's reading. On this build it often disagreed. On #10 the orchestrator rebutted round 1's F2 as moot; the meta-orchestrator found the production deployment of a pull request's own branch that made the finding real, and upheld it. On #13 the orchestrator's triage called round 2's F2 an edge case; the meta-orchestrator ran the module, showed that a dotted host normalized to the cloud metadata address, and sent it to the human as a security matter, and it was fixed.

Where neither scope nor context can settle a dispute, the two conditions decide instead of anyone's judgement: a `correctness` finding falls only to a passing test of its own failure scenario, and a `security` finding never falls to a ruling at all.

## Consequences

- Every rebuttal, and every deferral of a blocking finding, costs a second session, started from its brief, before the next round can run.
- Rulings are comments with a fixed form, so the reviewer can be handed them as settled, and a reader can list them ([the pipeline doc](../pipeline.md#the-rulings)).
- The meta-orchestrator is the same vendor's model as the orchestrator and the authors. Its independence is that of a separate session with a separate brief, not that of another vendor.

## What happened later

On 2026-12-12, pull request #13 (the safe fetch) had run nine rounds. Rounds 3 to 8 had judged one unchanged commit, and each found one more true edge-case input. The orchestrator deferred each one, and each deferral meant starting the meta-orchestrator, which moved the finding to issue #15 under a ruling. Then the next round found another. On seeing round 9, the owner said this should have reached them earlier. The owner then allowed the orchestrator to overrule the reviewer itself when it sees fit, on these terms:

- Its rulings are marked "by the owner's leave of 2026-12-12".
- A `security` finding is not covered: it is still fixed, or sent to the owner.
- A third failed round goes to the owner, not to another ruling.
- The test condition stays: a `correctness` finding overruled on its merits still needs a passing test of its failure scenario.

Before this, the orchestrator had also given the human's answer to escalations, as `**Decision**` comments under a general delegation for the build; the leave and the owner's correction took that over. In the same hour the orchestrator's attempt to merge #18, a change to the reviewer's own instructions, was refused by its own permission check, and the owner merged it. Since then a gate change merges only on the owner's own approval: #26, which added a second reviewer, was merged by the orchestrating session on the owner's explicit approval in the session.

**What it cost.** The reason for this record no longer held for those rounds: the session that triaged also ruled. On #13 round 10 the orchestrator rebutted F3 and F4 and then overruled them itself, with a test. On #16 round 6 it rebutted F2 and then overruled it as moot. No second session read those rebuttals. Seventeen findings were overruled this way, on #13 rounds 10 to 12, #16 rounds 4 to 6, #23 round 1 and #24 rounds 1 and 2: eleven were moved to tracked issues (#15, #19 and #27), one to the time after the merge, three fell to a test, and two were moot. On #23 and #24 the moved findings were blocking and the session's own triage had deferred them, so it ruled on its own deferrals; on #24 round 2 it overruled its own rebuttal, as moot, on a git diff.

**What it bought.** Less than it may seem. The meta-orchestrator's rulings had come between 14 seconds and about 3 minutes after their triage, so the leave saved little time per round. What changed was where a stuck pull request went: a third failed round now reached the owner, who could decide to stop reviewing, instead of a further ruling that let the next round run. Neither #13 nor #16 got a passing verdict from the first reviewer under the leave; both were waiting on the owner's answer about the merge when that reviewer's usage limit stopped round 13 of #13. Both then passed on their next round, with the second reviewer the owner allowed in its place, and merged. Nor was the leave a rubber stamp. On #13 round 11 the orchestrator, ruling under it, upheld F1 (a 103 Early Hints response broke the fetch), and it was fixed with ten raw-socket tests; on #23 round 1 it upheld F1, a refused-region visitor losing the sentence, which was fixed. The overrules that rested on a test rested on a real one: Node 24 does accept the `x-user-defined` label that round 10 said it rejects.

The rules of [Decision](#decision) are unchanged in the spec and in the meta-orchestrator's brief. The leave was the owner's answer for the rest of this build, not a change to the process.
