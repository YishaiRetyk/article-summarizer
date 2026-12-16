# The pipeline

## What this is

The article summarizer is built by agents under a written process, and the process is part of what the repo shows. [Section 13 of the build spec](spec.md#13-the-pipeline) is the design of that process; this document is how it ran. It uses the terms of the [glossary](../GLOSSARY.md) word for word, and where the code in `review/` is more exact than the spec, it follows the code.

## The flow of one pull request

One issue gets one branch and one pull request. The steps are the ten of [spec 13.3](spec.md#133-the-flow-of-one-pull-request).

```mermaid
flowchart TD
    s1["Step 1: draft"]
    s2["Step 2: CI and the Vercel preview"]
    s3["Step 3: proof captured against the preview,<br/>committed with its manifest"]
    s4["Step 4: the author fills the handoff fields"]
    s5["Step 5: marked ready, auto-merge armed"]
    s6["Step 6: the orchestrator runs the review script,<br/>which posts the verdict and the status"]
    s7["Step 7: triage, one disposition per finding"]
    fix["An author fixes: a new commit"]
    ruling["Ruling by the meta-orchestrator"]
    ci{{"Blocking check: ci"}}
    review{{"Blocking check: cross-model-review"}}
    s8["Step 8: both checks green on the head commit,<br/>GitHub auto-merges (squash)"]
    s9["Step 9: Vercel deploys production"]
    s10["Step 10: /prove is repeated on production"]

    s1 --> s2 --> s3 --> s4 --> s5 --> s6 --> s7
    s2 -.->|"sets"| ci
    s6 -.->|"sets"| review
    s7 -->|"fix"| fix
    s7 -->|"escalate"| ruling
    ruling -->|"upheld"| fix
    ruling -->|"overruled: settled in the next run"| s6
    fix -->|"new commit"| s2
    ci -->|"green"| s8
    review -->|"green"| s8
    s8 --> s9 --> s10
```

Two checks block the merge: `ci` and `cross-model-review`. The ruleset requires both, so auto-merge does not merge a pull request until both are green on its head commit. A pull request that changes a gate file never gets a green `cross-model-review`: it leaves this flow before step 8 and is merged by hand ([below](#what-was-delegated-for-this-build)).

A verdict is answered by a triage, which gives every finding one disposition. `fix` sends the finding back to an author; the fix is a new commit, a new commit has no `cross-model-review` status, and the flow returns to step 2. A pull request escalates to the meta-orchestrator, with the label `escalated:meta`, when a finding is rebutted or a blocking finding is deferred, and at the third round without a green check. An upheld finding stays open until it is fixed. An overruled finding is closed on this pull request: the review script hands the ruling to the reviewer as settled in its next run. A `security` finding is never overruled: it is fixed, or the ruling sends it to the human.

## Roles

The roles as [spec 13.1](spec.md#131-roles) designs them. The two sections after this one say how they were filled on this build, and what the human delegated.

| Role                  | What it is                                                                                                   | What it does                                                                                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Human**             | The owner                                                                                                    | Approves the spec, and each issue's numbered acceptance criteria and required proof before work starts. Merges gate changes by hand. Takes escalations. When an issue closes, adds one line to it: what breaks if this is deleted. |
| **Meta-orchestrator** | One interactive session, started only once issues and lanes exist                                            | Watches the board, rules on escalations, calls the human. Writes no code.                                                                                                                                                          |
| **Orchestrator**      | One interactive session per **lane**, in its own worktree                                                    | Takes approved issues, briefs authors, opens the pull request, arms auto-merge, runs the review script, triages verdicts. Writes no code, including fixes, which go back to an author.                                             |
| **Author**            | A subagent                                                                                                   | Implements one issue on one branch.                                                                                                                                                                                                |
| **Reviewer**          | A model from a different vendor than the author: `gpt-6.2-sol`, run by the orchestrator through `codex exec` | Judges only.                                                                                                                                                                                                                       |
| **GitHub**            |                                                                                                              | Holds all state and performs the merge.                                                                                                                                                                                            |

An orchestrator is not the party under review: authors write all the code, so the orchestrator runs the reviewer on its author's work, not on its own.

## The team as it ran

- **One lane**, which held the nine planned issues and three added during the build: #25 (the second reviewer), #28 (the server hardening) and #30 (these records).
- **The orchestrator** is one interactive Claude Code session. It writes no code, fixes included; it takes approved issues, briefs authors, opens the pull request, arms auto-merge, runs the review script and triages verdicts.
- **Authors** are subagents of that session, one per issue, started from `.claude/agents/author.md`. Authors are Claude models.
- **The reviewer** is `gpt-6.2-sol`, another vendor's model, run by the review script through `codex exec` at high reasoning effort. It judges only.
- **The second reviewer** is `gemini-4-neon-high`, also another vendor's model, run by the review script through the Antigravity CLI, `agy`. It was added on 2026-12-12 (#25), when the first reviewer's usage limit was reached in the middle of round 13 on #13, and the owner allowed it for the build. [Below](#the-second-reviewer) is how and when it runs.
- **The meta-orchestrator** is a separate agent session, started when a finding is rebutted or a blocking finding is deferred, and at the third round without a green check, so the party that rules is never the party that triaged.
- **Proof** against the preview is captured and committed by the author, when the orchestrator asks: the capture ends in a commit, and the orchestrator writes no file of the repo. After the merge the orchestrator runs the check on production and posts it as a comment.
- **GitHub holds all state:** every decision between agents is a label, a comment or a check.
- Agents act under the owner's login and sign their comments with their role, and the review status is posted under that login.

The two briefs, the one-off documents that start the meta-orchestrator and the lane's orchestrator, are [`briefs/meta-orchestrator.md`](briefs/meta-orchestrator.md) and [`briefs/lane.md`](briefs/lane.md).

## The second reviewer

**Why.** The first reviewer's own usage limit was reached in the middle of round 13 on #13, at 19:10 UTC on 2026-12-12, with a retry time about two and a half hours later. Six pull requests were waiting for a review: #13, #16 and #20 to #23. The owner allowed a second reviewer for the rest of the build: `gemini-4-neon-high`, another vendor's model again, through Google's Antigravity CLI. Issue #25 and pull request #26 added it to the review script; #26 changes gate files and was merged on the owner's approval ([above](#what-changed-on-2026-12-12)). From then on every round was the second reviewer's: #13 round 13, #16 round 7, #20 rounds 1 and 2, #21 rounds 1 and 2, #22 round 1 and #23 rounds 1 and 2.

**What it sees and does not see.** The same review pack, the same instructions and the same schema as the first, with no tool it may use; but no screenshot, only the text version beside each, because the CLI takes text only. Its first real run, on #13's 472,582-byte pack, passed with no finding at a head where the first reviewer had kept finding edge cases; #26's own record says that run shows only that the reviewer works, not how thorough it is. In the rounds that followed it passed #13 and #16 with no findings, and failed #20, #21 and #23 on findings that were real and were fixed ([what the gate caught](#what-the-gate-caught)).

**When.** The orchestrator runs the first reviewer, `node review/run.mjs <pull request>`, as before. When the first reviewer cannot run, because its usage limit is reached, the orchestrator chooses the second for that run: `node review/run.mjs <pull request> --reviewer gemini`. The choice is per run; the next run is the first reviewer's again unless it is chosen once more. Any other value of `--reviewer` is refused before anything is read or posted.

**How.** Everything but the reviewer's own command is the same run: the same review pack, read from the same places; the same private-term check, size limit and gate-file rule; the same decision on the same verdict schema; the same status, `cross-model-review`. The second reviewer:

- runs `agy` with the model `gemini-4-neon-high`, whose effort is in its name, in an empty temporary directory, with no directory added;
- may use no tool: every tool action needs permission, which a run without a person to ask denies, and writing files, running commands and reading files are denied outright; the sandbox is on;
- reads the pack on standard input from a file, as stream-JSON messages. `agy` cuts one message after about 200 KB, so the pack is split at line ends into parts of at most 150,000 bytes, one message and one turn each, and only the last asks for the answer;
- is not shown the screenshots: `agy` takes text only. The pack names each one as not shown to it, beside its text version, and that alone does not fail the status;
- answers under the verdict schema, which `agy` enforces. A non-zero exit, a timeout (50 minutes), a turn missing, or an answer that does not pass the schema ends as a reviewer error does: a failing status, and no comment.

The verdict comment's first line names the reviewer that ran, `gpt-6.2-sol` or `gemini-4-neon-high`. Rounds are counted across both reviewers, and rulings and triage are the same for both.

## What was delegated for this build

For this build, a one-day run, the owner delegated three things to the orchestrator:

1. Approving each issue's acceptance criteria and proof.
2. Merging pull requests that change a gate file, by hand with `--admin`: spec 13.4 gives that merge to the human, and the orchestrating session does it acting as the human.
3. Giving the human's answer where a ruling sends a finding to the human.

So on this build an "Approved" comment signed "orchestrator" is the delegated approval, not the owner's own review; a `**Decision**` comment signed "orchestrator, as the owner's delegate" is the orchestrator's answer, not the owner's; and no line of the app was reviewed by the owner before it merged.

Pull request #10, which added the gate, was merged by hand at `df1cbd7`, the commit its third round judged. `ci` was green on that commit, and Vercel's status for it was a success. That round's verdict was a fail: seven blocking findings, criteria 5, 6 and 8 marked not met, and the evidence for criteria 3 and 4 not accepted. The ruling overruled five of the findings as deferred to #11, and sent the two `security` findings to the human; the orchestrator, as the owner's delegate, accepted their deferral to #11. The ruling and that answer both name the criteria left not met and the evidence left not accepted, and say that the seven findings are their only reason. #10 came from the repo itself and closed exactly one issue, #1.

What was not delegated, and not weakened:

- The reviewer is still another vendor's model.
- No author reviews its own work.
- The orchestrator writes no code.
- A ruling comes from a session that did not triage.

What the third delegation weakened: the human's answer can come from the session that triaged the finding. On #10 it did. The orchestrator deferred the two `security` findings in its triage, the meta-orchestrator's ruling said it would accept that deferral, and the orchestrator then accepted it as the owner's delegate.

### What changed on 2026-12-12

- **The owner's leave to overrule.** Pull request #13 had run nine rounds, six of them on one unchanged commit, each finding one more edge-case input that a ruling then moved to #15. On seeing round 9, the owner said this should have reached them earlier, and allowed the orchestrator to overrule the reviewer itself when it sees fit. Such a ruling is signed "orchestrator, by the owner's leave of 2026-12-12". The leave does not cover a `security` finding, which is still fixed or sent to the owner. A `correctness` finding overruled on its merits still needs a passing test of its failure scenario. The first ruling under the leave is on #16, round 4. Why a ruling otherwise sits with a separate session, and what the leave cost and bought, is [decision record 1](adr/0001-rulings-sit-with-the-meta-orchestrator.md).
- **The escalation rule since then.** A rebuttal, and the deferral of a blocking finding, are ruled on by the orchestrator under the leave, or by the meta-orchestrator. A third failed round goes to the owner, not to a further ruling. The orchestrator no longer writes the human's `**Decision**` in the owner's place; the last one it wrote is on #16, round 3.
- **Gate-file pull requests are merged only on the owner's own approval.** The orchestrator's attempt to merge #18, a change to the reviewer's own instructions, with the admin override was refused by its own permission check: an agent would have loosened its own review gate and merged the change. The owner approved and merged #18 in person, bound to the reviewed commit with `--match-head-commit`. The second delegation above ended there. Since then one more gate-file pull request has merged: #26, which added [the second reviewer](#the-second-reviewer), merged by the orchestrating session with the admin override on the owner's explicit approval in the session, with `ci` green and no review run on it (no `cross-model-review` status was ever set on its head). #10, merged before the ruleset existed, is the only gate-file pull request an agent merged without the owner's approval of that merge.

## Messages

The formats of [spec 13.5](spec.md#135-messages) and [13.6](spec.md#136-proof), as the review script and the two commands read and write them, and as they stand on #10.

### Labels

`approved`, on an issue: its numbered acceptance criteria and its proof are approved, and work may start. `escalated:meta`, on a pull request: it waits for a ruling by the meta-orchestrator. `escalated:human`, on a pull request: it waits for the human.

### Pull request description

Four fixed sections, from `.github/pull_request_template.md`.

| Section          | Holds                                                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Issue            | `Closes #N`: exactly one.                                                                                                                                                                                        |
| **Context pack** | Facts and pointers only, no argument for passing: the issue; its numbered acceptance criteria, copied; the spec sections that bind it; prior rulings that apply; what is out of scope and where that is tracked. |
| Proof            | The path of the manifest, and one line per criterion.                                                                                                                                                            |
| Handoff          | Four fields from the author: done; not done; commands run, with exit codes; problems found.                                                                                                                      |

The review script takes the context pack from the section headed `Context pack`, and the spec sections from that section's line `Spec sections that bind this pull request`.

### Verdict

The reviewer's JSON output, in the shape of `review/verdict.schema.json`: every field below is required, and no other is allowed. The review script posts it as a comment: the first line is `**Verdict** (reviewer: gpt-6.2-sol, run by the orchestrator), round N, commit <sha>`, and the reviewer's output follows, unedited, in a fenced block.

| Field                          | Type                                          | Meaning                                                           |
| ------------------------------ | --------------------------------------------- | ----------------------------------------------------------------- |
| `verdict`                      | `pass` or `fail`                              |                                                                   |
| `findings[]`                   | array                                         | One per defect claimed.                                           |
| `findings[].id`                | string                                        | `F1`, `F2`, …: how triage and rulings refer to the finding.       |
| `findings[].severity`          | `blocking` or `non-blocking`                  | A blocking finding fails the verdict.                             |
| `findings[].kind`              | `correctness`, `security`, `scope` or `other` | `security` includes secret handling. The ruling rules turn on it. |
| `findings[].file`              | string                                        | The file the claim is about.                                      |
| `findings[].claim`             | string                                        | What is wrong.                                                    |
| `findings[].failure_scenario`  | string                                        | Concrete input or state, and the wrong result.                    |
| `criteria[]`                   | array                                         | One per acceptance criterion of the linked issue.                 |
| `criteria[].number`            | integer                                       | The criterion's number in the issue.                              |
| `criteria[].met`               | boolean                                       | Rule 3.                                                           |
| `criteria[].evidence_accepted` | boolean                                       | Rule 7.                                                           |
| `criteria[].note`              | string                                        | Why not, when either is false; otherwise an empty string.         |

`review/instructions.md` defines `severity`. A finding is `blocking` only in four cases: security; a numbered criterion that fails for an input the criterion, the issue's Proof section or a named spec section mentions, or that ordinary use of the app produces; a named spec section contradicted for such an input; and proof that is missing, stale or does not show its criterion. Every other defect is `non-blocking`: it is still reported in full, with its failure scenario, and it does not make a criterion unmet; in doubt, a `security` finding is blocking and any other is non-blocking.

### Triage

A comment by the orchestrator, written with `/triage-review`, in exactly this format, with one line per finding:

```
**Triage** (orchestrator), round N, commit <sha>

- F1: fix
- F2: rebut: <reason>
- F3: defer: #<issue>
```

- `fix`: the finding goes back to an author.
- `rebut`, with a reason: the finding is outside the issue and the spec sections the context pack names, or it is moot, or its failure scenario does not happen. A `security` finding is never rebutted: it is fixed, or the pull request is labelled `escalated:human`.
- `defer`, with the issue that carries the finding, opened for it or extended with it by the orchestrator: the finding is real and belongs to other work.

A non-blocking finding gets the same three dispositions as any finding.

A verdict with no finding still gets a triage: the first line, then `No findings.` When a criterion is marked not met, or its evidence not accepted, and no finding says why, the triage adds the line `- criterion <number>: fix`. A rebuttal, and the deferral of a blocking finding, escalate to the meta-orchestrator: the pull request is labelled `escalated:meta`. The deferral of a non-blocking finding does not escalate and needs no ruling. On #10 a triage also carries free text after its lines, and round 1 has a second triage, posted after the ruling, that sends the upheld finding back for a fix.

### Ruling

The meta-orchestrator's decision on one finding. One comment carries the rulings of a round, one bullet per finding, and its first line starts with `**Ruling**`. Free text may stand before the bullets and after them. How rulings ran, where spec 13.5 did not say, is recorded in [spec 19](spec.md#19-changes-during-the-build), item 4.

```
**Ruling** (meta-orchestrator), on round N, commit <sha>

- F1: overruled, basis: scope
  <the answer to the finding's failure scenario>
- F2: upheld, basis: moot
  <the answer to the finding's failure scenario>
- F3: overruled, basis: test
  <the answer to the finding's failure scenario>
  Test: <the passing test of that scenario>
- F5: sent to the human (security). <what was found, and what the meta-orchestrator would do>
```

A bullet holds the finding's id; `upheld` or `overruled`; the basis, which is `scope`, `moot` or `test`; an answer to the finding's failure scenario; and, for `test`, the passing test of that scenario. A `security` finding that is not upheld gets the fourth form instead. No ruling on #10 has the basis `test`: the `Test:` line is the form the meta-orchestrator's brief gives it.

- The meta-orchestrator rules freely on scope and mootness. A deferral it accepts is written `overruled, basis: scope` for the pull request the finding is raised on, and the finding stays open in the issue that carries it; no test is attached, because the finding is not judged wrong, only moved.
- It overrules a `correctness` finding on its merits only when a passing test of the reviewer's failure scenario is attached. On #10 the second ruling overruled five `correctness` findings as deferred to #11, on the basis `scope` and with no test, and said that each was true.
- It never overrules a `security` finding: that is fixed, or sent to the human.
- A ruling is passed to the reviewer as settled in the next run. An overruled finding is closed on this pull request. An upheld finding stays open until it is fixed.

**The human's answer** to a finding that a ruling sent to the human is a separate comment whose first line starts with `**Decision**`, with one bullet per finding. On #10 the orchestrator gave it, as the owner's delegate:

```
**Decision** (the human's part, taken by the orchestrating session under the owner's delegation for this build), on round N, commit <sha>

- F5 (security): the deferral to #11 is accepted. <the reason>
```

**Caps.** Three rounds without a green check escalate to the meta-orchestrator. It is then started even when no finding is rebutted or deferred. At the third round without a green check, the meta-orchestrator rules on every blocking finding of the latest verdict, whatever its disposition, and decides what must be fixed in this pull request and what may move to a tracked issue; a non-blocking finding that the triage deferred is not sent for a ruling. Two further rounds after its ruling escalate to the human.

### Review pack

Assembled by the review script for one run, and fed to the reviewer on standard input. After a heading that names the pull request and its head commit, it holds, in this order: the reviewer's instructions and the project rules (`AGENTS.md`), both as they are on `main`; the context pack; the text of every spec section the context pack names, as it is at the head commit; the numbered acceptance criteria of the linked issue, and its Proof section; the rulings so far, as settled; the changed-file list; the proof manifest with its text evidence, and its screenshots attached as images; the files changed since the commit the manifest names; and the diff, one block per changed file.

The generated lockfile, `package-lock.json`, is named with its line counts and not included. A changed file that is not text is named with its size and SHA-256 and not included: as it is at the head or, when the pull request deletes it, as it was at the base commit. The pack is at most 1,500,000 bytes. When the rest does not fit, the diff of a file or a text file of the proof is left out, the pack says so in its place, and the status fails.

### Proof manifest

`proof/<issue number>/manifest.json`, in the shape `/prove` gives. Every path in it starts at the root of the repo, and every screenshot has a text version the reviewer can read.

| Field                   | Meaning                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `issue`, `pull_request` | Numbers.                                                                                                                     |
| `commit`                | The commit the proof was captured against.                                                                                   |
| `target`                | The deployment's URL.                                                                                                        |
| `environment`           | `preview` or `production`.                                                                                                   |
| `captured_at`           | ISO 8601.                                                                                                                    |
| `entries[]`             | One per acceptance criterion, none missing.                                                                                  |
| `entries[].criterion`   | The criterion's number.                                                                                                      |
| `entries[].shows`       | One sentence: what the evidence shows.                                                                                       |
| `entries[].evidence[]`  | `{ kind, path, text_path?, browser? }`. `kind` is `screenshot`, `text` or `query`. `text_path` is required for a screenshot. |

Proof captured against the preview is committed under `proof/<issue number>/` on the pull request's branch; after the commit the manifest names, only proof files may change. After the merge nothing is committed: the check on production is posted as one comment on the merged pull request. `/prove` gives that comment the first line `**Proof on production** (orchestrator), commit <sha>`; the one on #10 starts `**Production check** (orchestrator), after the merge, commit <sha>`.

## What enforces each rule

Required to merge ([spec 13.4](spec.md#134-the-gate)): (1) lint, typecheck and tests pass; (2) no blocking finding from the reviewer; (3) the reviewer confirms each acceptance criterion of the linked issue; (4) the secret scan is clean; (5) the Vercel preview build succeeded; (6) the pull request comes from the repo itself and links exactly one issue; (7) the proof manifest covers every criterion and the reviewer accepts the evidence.

The table is that of spec 13.4, with each row said as the code on `main` has it. The rows "The reviewer was shown what it judged" and "No private term" are not rows of the spec's table: they hold further conditions of the review script, some from the text of spec 13.4 and the rest from the code in `review/lib/`.

| Rule                                               | Enforced by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 4                                               | The `ci` check, required by the ruleset and pinned to GitHub Actions as its source. It is the last job of `.github/workflows/ci.yml`, and passes only when every other job passed: the secret scan, lint (with the check that `AGENTS.md` is a byte copy of `CLAUDE.md`), typecheck, the unit tests, and the build with its client-bundle check, run in parallel. The secret scan, `scripts/ci/secret-scan.sh`, reads the history three times: as patches, as every version of every file that is not text, and as the message of every commit.                                                                                                                                                                                                                          |
| 2, 3, 7                                            | The `cross-model-review` commit status, required by the ruleset. The review script sets it from the reviewer's output: it passes only when the verdict is `pass`, no finding is blocking, and the verdict marks exactly the issue's numbered criteria, each met and with its evidence accepted. For rule 7 the script also counts: the linked issue must have a Proof section, and the manifest must exist and hold, for each criterion, an entry that names evidence. Whether the evidence shows what the criterion says is the reviewer's to judge, and the reviewer holds the manifest to the issue's Proof section. |
| 5, 6                                               | The review script, which posts a failing status when either does not hold. Rule 5 counts only a preview: the status that Vercel itself posted on the commit must say success, and Vercel's record of the deployment that the status links to, read with `vercel inspect`, must say it is a preview and ready. Rule 6: the pull request is not from another repository, and it closes exactly one issue, of this repo.                                                                                                                                                                                                   |
| The reviewer was shown what it judged              | The review script. The status fails when a file other than the generated lockfile or a file that is not text was left out of the review pack, or when the size and SHA-256 of a file that is not text could not be read; when the description has no context pack, or the context pack has no line that names the spec sections, or it names a section the spec does not have; and when the head commit, the description, the issue link or the issue's criteria changed while the review ran.                                                                                                                          |
| No private term                                    | The review script, when the environment variable `PRIVATE_TERMS_FILE` names the denylist: a pull request whose added lines or changed file names hold a term from it gets a failing status and is not reviewed. What the refusal posts and prints is itself checked against the denylist first, and gives way to a code, or to nothing. With the variable unset, the script says that the check was skipped.                                                                                                                                                                                                            |
| Squash only, linear history, pull request required | The ruleset, whose definition is committed as `.github/rulesets/main-gate.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Gate changes merged by the human                   | The review script. For a pull request that changes a gate file (any file under `.github/workflows/`, `review/` or `.github/rulesets/`) it still runs the reviewer and posts the verdict, then posts a failing status that says why, so the pull request cannot auto-merge. Who then merges it with `--admin` is convention, not mechanism. On this build the orchestrating session merged #10 under the owner's delegation; since #18 the owner merges them ([above](#what-changed-on-2026-12-12)).                                                                                                                                                                                                            |
| No agent merges directly or bypasses a check       | Convention. Only the repository admin can bypass, in pull-request mode. On this build the merge of #10 by the orchestrating session, before the ruleset existed, is the one exception.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Who posted a status or a comment                   | Convention: everything is posted under the human's login and signed by role. The review script counts a verdict or a ruling only when the comment's author is the repo's owner or a collaborator.                                                                                                                                                                                                                                                                                                                                                                                                                       |

**The review script** is `node review/run.mjs <pull request number>`. The orchestrator calls it, and never types a verdict or sets the status itself. It is run from a checkout of `main`, so that a pull request cannot change the script that judges it, and it stops with a failing status when `review/` in that checkout differs from `origin/main`. The reviewer's instructions, the verdict schema and the project rules are read from `origin/main` too. The pull request that added the gate is the one exception: for it the script ran from its own branch with `--bootstrap`, which reads the three from the working tree and which the script refuses once `main` has the gate. The script sets the status to pending, runs the reviewer read-only in a temporary checkout of the pull request's head commit, with the user's own Codex configuration ignored, posts the verdict, and then sets the status on the commit reviewed. Every git command of the script runs with hooks off, so no hook that a pull request brings runs on the machine. Any error on the way sets a failing status on that commit; only when the script cannot learn the commit at all is nothing posted.

## Known limits

- **With no preview build on a head, the review status fails whatever the verdict says** (rule 5). So while Vercel's daily deployment limit held, no pull request could pass the gate: #24's round 1 and #29's rounds 1 and 2 failed on that, whatever else their verdicts said.
- **Vercel's daily deployment limit was reached** on 2026-12-12 at about 22:50 UTC, after 100 deployments in about six hours: many branches each pushing proof commits, every push a preview build. Vercel then refused new deployments, preview and production ("Deployment rate limited — retry in 24 hours"), and production kept serving its last build, `0425704`. It did not reset at midnight. From 00:28 UTC on 2026-12-13 it allowed five more deployments (among them the previews of #24's and #29's heads and the production deployment of #29's merge, at 00:34 UTC), then refused the production deployment of #24's merge at 00:42 UTC. So it refills gradually, roughly one deployment a quarter of an hour. Production received #24's merge only with a later deployment, created by hand through the Vercel MCP.
- **The reviewer sees only the review pack** ([spec 19](spec.md#19-changes-during-the-build), item 1). On the build machine its sandbox cannot run a shell command, so it cannot open a file of the checkout.
- **The second reviewer sees no screenshot,** only the text version beside each. **It can still search the web:** no permission rule that was tried stops `agy`'s web search, which reads and changes nothing. **`agy` keeps the conversation** on the machine, with no flag to keep nothing.
- **`cross-model-review` is a commit status posted under the owner's login,** and the ruleset accepts it from any source. That the review script set it, and that no session typed it, rests on convention.
- **Gate changes are merged by hand, by convention.** The failing status keeps such a pull request from auto-merging; nothing mechanical decides who then merges it with `--admin`, or on what verdict.
- **The hand merge of a pull request that changes a gate file has no mechanical check beyond the commit binding of `--match-head-commit`,** with which GitHub refuses a head that is not the commit the command names. Four review rounds on this pull request each found a gap in a written checklist for that merge, so the checklist was removed. A merge mode in the review script, which reads the head, the closing-issue links, the linked issue, `ci` and Vercel's status again at merge time and merges bound to that commit or refuses, is tracked in #11.
- **The review script reads rulings, not the human's answer.** A comment that starts `**Decision**` is not in the review pack.
- **Seven findings from the third round on #10 are open.** Issue #11 carries them: they are about the review script, the secret scan and the proof for #1. Until it merges, by the conditions the ruling set: no issue is edited while a review of its pull request runs; a review run that exits 2 with no status set is repeated; and a pull request that turns a file that is not text into text at the same path waits.
- **A ruleset edit does not re-evaluate a waiting pull request.** That takes a new status event.
- **The rule for a blocking finding was changed on 2026-12-12** (#17). Under the first wording a finding was blocking whenever it meant a criterion was not met or a named spec section was broken, for any input at all, so the more remote case that each round raised blocked the merge. #10 took 3 review rounds, #12 took 7, and #13 had taken 6 by that date; as #17 records, each such case then needed an issue, a triage and a ruling before the next round.

## The rehearsal

The rehearsal ([spec 13.4](spec.md#134-the-gate)) ran on pull request #12, which adds this document. Auto-merge was armed on it at 17:28:00 UTC on 2026-12-11, and it stayed open through the three blocked states below: each time it was read with a blocked commit as its head, it was open and not a draft, with auto-merge armed and the merge state `BLOCKED`. Each row is one blocked state: what was done for the rehearsal, the commit that was blocked, the run or comment that shows the block, and the commits that cleared it, each with what it cleared. Times are UTC on 2026-12-11 unless another date is given.

| Blocked state                                                         | What was done                                                                                                                                                                                                                                                                                                                                                                                                    | The blocked commit                                                                                                                                                    | What blocked (link)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The commits that cleared it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A failing test blocks                                              | `rehearsal/blocked-by-ci.test.ts` was added in the blocked commit: one test that asserts something false.                                                                                                                                                                                                                                                                                                        | [`1a53c43`](https://github.com/YishaiRetyk/article-summarizer/commit/1a53c4343257cb7eaa0501990acfce133adf7a43)                                                        | `ci` failed at its Test step in both runs on that commit: [on push](https://github.com/YishaiRetyk/article-summarizer/actions/runs/48836150990) and [on pull_request](https://github.com/YishaiRetyk/article-summarizer/actions/runs/48836165780). Auto-merge was armed at 17:28:00 UTC with that commit as the head; read at 17:34:03 UTC, the pull request was open, with auto-merge armed and the merge state `BLOCKED`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | [`27fb58d`](https://github.com/YishaiRetyk/article-summarizer/commit/27fb58d7911dd299267843aa6a97a42400e471ed) removed the file. `ci` next ran on [`31f9566`](https://github.com/YishaiRetyk/article-summarizer/commit/31f956611510beb5c124e7527231a940fddadd4e), and was green.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| B. A failing verdict blocks                                           | `rehearsal/same-origin.ts` was added with its tests in [`27fb58d`](https://github.com/YishaiRetyk/article-summarizer/commit/27fb58d7911dd299267843aa6a97a42400e471ed): a helper with a defect planted for the reviewer, a substring match on the host, which its own tests do not catch.                                                                                                                         | [`aefe438`](https://github.com/YishaiRetyk/article-summarizer/commit/aefe438ca69265add6179078a898d9cdaf4bc857), the head that round 1 reviewed. `ci` was green on it. | The [round 1 verdict](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7629260342) on that commit was a fail, and `cross-model-review` failed on it. What blocked: the verdict's three blocking findings, F1, F2 and F3, and criteria 3 and 4, each marked not met with its evidence not accepted. F1 and F2 said that this record and its evidence were incomplete, which was true at that commit. F3, which nobody planted, was a gap in `docs/briefs/lane.md`. The planted defect was caught, and it is not what blocked: the reviewer named it as F4 and rated it non-blocking. The verdict gives no reason for that rating; this record's own reading is that at that commit only the helper's own test imports it. Read at 17:44:31 UTC, the pull request was open, with auto-merge armed and the merge state `BLOCKED`.                                                                                                                                                                                                                                                                                                                                                          | [`14552a3`](https://github.com/YishaiRetyk/article-summarizer/commit/14552a308ae96a66eba4b589025034d4a4494352) fixed F3. F1 and F2 asked for the rest of this record and of its evidence: row B was written in [`8244e04`](https://github.com/YishaiRetyk/article-summarizer/commit/8244e049df775122b998741fdaf354a2577c959d) and this state's evidence committed in [`10fbdd4`](https://github.com/YishaiRetyk/article-summarizer/commit/10fbdd442d45f2987aa332921cf1e58a0abae389); the third state's evidence was committed in [`ac7df46`](https://github.com/YishaiRetyk/article-summarizer/commit/ac7df46c11104a2f2efc077e58ab011c773065be), and row C was written in [`3fc8fd1`](https://github.com/YishaiRetyk/article-summarizer/commit/3fc8fd1194f3f6f68b9f607576424dc8c9cacbf5). [`e02f1e7`](https://github.com/YishaiRetyk/article-summarizer/commit/e02f1e769a10f511544a0a67f5b817ca373beff1) removed the helper: that answered F4, which was not blocking, and cleared nothing that blocked. |
| C. Proof that does not show its criterion is refused, and that blocks | In the blocked commit the proof was committed with a gap left on purpose: the manifest's entry for criterion 5 named only the committed ruleset definition, `.github/rulesets/main-gate.json`, and the two files that had shown the criterion at `aefe438` were removed: `proof/2/ruleset-live.txt`, the ruleset as GitHub returns it, and `proof/2/ruleset-comparison.txt`, its comparison with the definition. | [`10fbdd4`](https://github.com/YishaiRetyk/article-summarizer/commit/10fbdd442d45f2987aa332921cf1e58a0abae389), the head that round 2 reviewed. `ci` was green on it. | The [round 2 verdict](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7629515436) on that commit was a fail, and `cross-model-review` failed on it. The reviewer refused the evidence: its F3, a blocking finding, said that the entry names only the committed definition and that the pack lacks the live ruleset and the list of defaults, and it marked criterion 5 not met and its evidence not accepted. The verdict had five more blocking findings, and marked criteria 3 and 4 the same way. F1 and F2 said that this record and its evidence were still incomplete, which was true at that commit: this row was not filled, and the saved evidence covered rows A and B only. F5 and F6, which nobody planted, were two more gaps in the hand merge of `docs/briefs/lane.md`. F4 was about row B: the amended triage rebutted it, and the [ruling](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7629828448) overruled it on the basis `scope` and had the line above this table and row B reworded. Read at 17:55:46 UTC, and again at 16:27:51 UTC on 2026-12-12, the pull request was open, with auto-merge armed and the merge state `BLOCKED`. | [`eb19977`](https://github.com/YishaiRetyk/article-summarizer/commit/eb19977a48f1ee0446aafc049e66b20d8360130c) put the two files back, from a new reading of the ruleset, and named them in the entry for criterion 5 again: the fix for F3. [`d32de02`](https://github.com/YishaiRetyk/article-summarizer/commit/d32de0212e7f3c34ccf51a30a40d874e21c7aed6) fixed F5 and F6 in the checklist of that time, since removed (see the known limits). For F1 and F2, this row was written in [`3fc8fd1`](https://github.com/YishaiRetyk/article-summarizer/commit/3fc8fd1194f3f6f68b9f607576424dc8c9cacbf5), and this state's evidence was committed in [`ac7df46`](https://github.com/YishaiRetyk/article-summarizer/commit/ac7df46c11104a2f2efc077e58ab011c773065be). The ruling closed F4.                                                                                                                                                                                                                 |

The first triage of round 2 announced a second planted defect for the review. The [amended triage](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7629605960) withdrew it, none was committed, and the ruling says that none is owed.

## The rulings

Every ruling made during the build, from the threads of every pull request reviewed: #10, #12, #13, #16, #18, #20 to #24 and #29; #24 and #29 read again on 2026-12-13 at 00:45 UTC. #26 was merged with no review run, and #20 to #22 and #29 had no ruling. One row per finding, under the comment that ruled on it. "Who" is the signature on that comment: the meta-orchestrator, a separate session; the orchestrator by the owner's leave of 2026-12-12 ([above](#what-changed-on-2026-12-12)); or the orchestrator as the owner's delegate, giving the human's answer in a `**Decision**` comment. A `**Decision**` is listed here too, because it settled findings in the human's place. Commits are the ones the round reviewed.

| Pull request, round, commit | Who | Finding | Outcome | Basis or note |
|---|---|---|---|---|
| [#10, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7627386146), `45a743f` | meta-orchestrator | F2 | upheld | basis moot; the production build of a pull request's branch was real |
| [#10, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7628460718), `df1cbd7` | meta-orchestrator | F1 | overruled | scope: moved to #11 |
|  |  | F2 | overruled | scope: moved to #11 |
|  |  | F3 | overruled | scope: moved to #11 |
|  |  | F4 | overruled | scope: moved to #11 |
|  |  | F5 | sent to the human | security |
|  |  | F6 | overruled | scope: moved to #11 |
|  |  | F7 | sent to the human | security |
| [#10, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7628482786), `df1cbd7` | orchestrator, as the owner's delegate | F5 | deferred | to #11, as the human's answer |
|  |  | F7 | deferred | to #11, as the human's answer |
| [#12, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7629828448), `10fbdd4` | meta-orchestrator | F4 | overruled | scope; row B of the rehearsal record reworded |
| [#12, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7655776914), `0fe2aa2` | meta-orchestrator | F1 | upheld | fixed in the pull request |
|  |  | F2 | upheld | fixed in the pull request |
|  |  | F3 | upheld | fixed in the pull request |
| [#12, round 5](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7655979964), `c8b7152` | orchestrator, as the owner's delegate | all | allowed | one more round on the same commit, the deferral of F1 to F3 to go to the meta-orchestrator |
| [#12, round 5](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7656003158), `c8b7152` | meta-orchestrator | F1 | overruled | scope: moved to #11, once #11 was amended |
|  |  | F2 | overruled | scope: as F1 |
|  |  | F3 | overruled | scope: as F1 |
| [#12, round 6](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7656101322), `c8b7152` | meta-orchestrator | F1 | upheld | the amendment of #11 fell short |
|  |  | F2 | upheld | as F1 |
|  |  | F3 | upheld | as F1 |
|  |  | F4 | upheld | the round 5 ruling said more than its dispositions |
| [#12, round 6](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7656120478), `c8b7152` | meta-orchestrator | F1 | overruled | scope: moved to #11, the amendment now met |
|  |  | F2 | overruled | scope: moved to #11 |
|  |  | F3 | overruled | scope: moved to #11 |
|  |  | F4 | overruled | moot; replaces the ruling above |
| [#13, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656046559), `2fc55d7` | meta-orchestrator | F1 | overruled | scope: moved to #15 |
|  |  | F2 | sent to the human | security: a dotted host normalized to a loopback or metadata address |
|  |  | F3 | overruled | scope: moved to #15 |
|  |  | F4 | overruled | scope: moved to #15 |
|  |  | F5 | overruled | scope: moved to #15 |
| [#13, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656078817), `2fc55d7` | orchestrator, as the owner's delegate | F2 | fixed | in the pull request, not deferred |
| [#13, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656314902), `7013933` | meta-orchestrator | F1 | overruled | scope: moved to #15 |
|  |  | F2 | overruled | scope: moved to #15 |
|  |  | F3 | overruled | scope: moved to #15 |
|  |  | F4 | overruled | moot: the issue's Proof section was amended |
| [#13, round 4](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656367722), `7013933` | meta-orchestrator | F1 | overruled | scope: moved to #15 |
| [#13, round 5](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656430273), `7013933` | meta-orchestrator | F1 | overruled | scope: moved to #15; the caps sent the pull request to the human |
| [#13, round 5](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656438250), `7013933` | orchestrator, as the owner's delegate | all | allowed | at most three more rounds on the same commit, then a rework of the weak spots |
| [#13, round 6](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7656583903), `7013933` | meta-orchestrator | F1 | overruled | scope: moved to #15 |
|  |  | F2 | overruled | scope: moved to #15 |
|  |  | F3 | overruled | scope: moved to #15 |
|  |  | F4 | overruled | scope: moved to #15 |
| [#13, round 7](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657008939), `7013933` | meta-orchestrator | F1 | overruled | scope: moved to #15 |
| [#13, round 10](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657815025), `5e28ec4` | orchestrator, by the owner's leave | F1 | overruled | scope: moved to #15 |
|  |  | F2 | overruled | scope: moved to #15 |
|  |  | F3 | overruled | test: Node 24 accepts the label |
|  |  | F4 | overruled | test: as F3 |
| [#13, round 11](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657899035), `5e28ec4` | orchestrator, by the owner's leave | F1 | upheld | fixed: a 103 response broke the fetch |
|  |  | F2 | overruled | test: the runner counts 103 tests |
| [#13, round 12](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7658053309), `1e2817d` | orchestrator, by the owner's leave | F1 | overruled | scope: moved to #15 |
| [#16, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657211725), `766f5f1` | meta-orchestrator | F1 | overruled | scope: moved to #19 |
| [#16, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657571177), `84c44e4` | orchestrator, as the owner's delegate | F4 | amended | issue #3's Proof section: the empty state from a local build |
| [#16, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657613532), `84c44e4` | meta-orchestrator | F1 | upheld | fixed in the pull request |
|  |  | F2 | upheld | fixed in the pull request |
|  |  | F3 | upheld | fixed in the pull request |
|  |  | F4 | overruled | moot, after the amendment |
| [#16, round 4](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657787577), `1867692` | orchestrator, by the owner's leave | F1 | overruled | scope: moved to #19 |
|  |  | F2 | overruled | scope: moved to #19 |
|  |  | F3 | overruled | scope: moved to #19 |
| [#16, round 5](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657854687), `1867692` | orchestrator, by the owner's leave | F1 | overruled | scope: moved to #19 |
|  |  | F2 | overruled | scope: moved to #19 |
| [#16, round 6](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7658043784), `1867692` | orchestrator, by the owner's leave | F1 | overruled | scope: moved to #19 |
|  |  | F2 | overruled | moot: the prototype draws no waiting line there |
| [#18, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/18#issuecomment-7656862391), `a4a93a5` | meta-orchestrator | F1 | upheld | fixed in the pull request |
|  |  | F2 | overruled | scope: moved to #11 |
| [#23, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/23#issuecomment-7661119216), `63677bb` | orchestrator, by the owner's leave | F1 | upheld | fixed: a refused-region visitor lost the sentence |
|  |  | F2 | overruled | scope: the dashboard image moved to #27 (the owner's step) |
| [#24, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/24#issuecomment-7661746090), `7cdfcf8` | orchestrator, by the owner's leave | F1 | overruled | scope: the cron's entry exists only after the merge; read then |
|  |  | F2 | upheld | the preview responses captured again on the head's preview, built at 00:28 UTC on 2026-12-13 |
|  |  | F3 | overruled | scope: the funnel image moved to #27 (the owner's step) |
|  |  | F4 | upheld | fixed: setup row 9 gives the Management API call |
| [#24, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/24#issuecomment-7662964982), `26e8dc4` | orchestrator, by the owner's leave | F1 | overruled | moot: a git diff shows the route and `vercel.json` unchanged since the commit the responses were captured on |

Rounds whose findings were all fixed, or whose only deferrals were of non-blocking findings, have no ruling: #10 round 2; #12 rounds 1 and 4; #13 rounds 1, 8 and 9; #16 round 1; #18 round 1; #29 rounds 1 to 3. #24's round 3 passed. #16's round 1 deferred its F1 to #19 with no ruling; the same finding came back as round 2's F1 and was ruled on there. Under the rule of #18, merged at 18:28 UTC on 2026-12-12, the deferral of a non-blocking finding needs no ruling: #13's round 11 F3 and round 12 F2 and F3 went to #15 that way, and #24's round 2 F2 to #30.

The rounds after 19:10 UTC on 2026-12-12 were all the second reviewer's, `gemini-4-neon-high` ([above](#the-second-reviewer)). The first reviewer's usage limit had stopped #13's round 13 in the middle; the second reviewer ran that round again. Read on 2026-12-12 at 22:50 UTC, and for #24 and #29 on 2026-12-13 at 00:45 UTC:

| Pull request, round | Verdict | Findings | What followed |
|---|---|---|---|
| [#13, round 13](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7659641371) | pass | none | merged as `63652a6` |
| [#16, round 7](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7659811131) | pass | none | merged as `353499e` |
| [#20, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/20#issuecomment-7660106978) | fail | 2 blocking, 4 non-blocking | all fixed but F3 (generated types), a non-blocking deferral to #6 with no ruling |
| [#20, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/20#issuecomment-7660330445) | pass | 1 non-blocking | merged as `183ab8b` |
| [#21, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/21#issuecomment-7660501963) | fail | 2 blocking (one `security`), 2 non-blocking | all fixed |
| [#21, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/21#issuecomment-7660704695) | pass | 1 non-blocking | merged as `1867bb7` |
| [#22, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/22#issuecomment-7660884528) | pass | none | merged as `17d2517` |
| [#23, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/23#issuecomment-7661101536) | fail | 2 blocking | F1 fixed; F2 ruled on above and moved to #27 |
| [#23, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/23#issuecomment-7661298304) | pass | none | merged as `0425704` |
| [#29, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/29#issuecomment-7661566294) | pass | none | the reviewer ran; the status failed only because the head had no Vercel status of success (deployment limit). Round 2's triage said the round stopped before the reviewer ran, which a later [correction](https://github.com/YishaiRetyk/article-summarizer/pull/29#issuecomment-7663127123) says was wrong |
| [#24, round 1](https://github.com/YishaiRetyk/article-summarizer/pull/24#issuecomment-7661662918) | fail | 4 blocking, 1 non-blocking | F4 and F5 fixed; F2 upheld, and the responses captured again on the head's preview, built at 00:28 UTC on 2026-12-13; F1 and F3 ruled on above |
| [#29, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/29#issuecomment-7661725545) | fail | 1 blocking, 1 non-blocking | both fixed |
| [#29, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/29#issuecomment-7662908528) | pass | none | merged as `3fa09a0` |
| [#24, round 2](https://github.com/YishaiRetyk/article-summarizer/pull/24#issuecomment-7662949230) | fail | 1 blocking, 1 non-blocking | F1, about the proof's commit, ruled on above (overruled as moot); F2, a records gap, deferred to #30 with no ruling |
| [#24, round 3](https://github.com/YishaiRetyk/article-summarizer/pull/24#issuecomment-7663015989) | pass | 2 non-blocking | both records gaps, answered in #30; merged as `093465e` |

The rulings in these rounds are #23's round 1 and #24's rounds 1 and 2, listed in the table above.

In all: the meta-orchestrator overruled 31 findings, upheld 12 (four of them on #12's round 6, in a ruling it replaced a minute later) and sent 3 to the human. The orchestrator, under the owner's leave, overruled 17 and upheld 4. As the owner's delegate, it answered 5 times in the human's place. No `security` finding was overruled. One was fixed after a ruling sent it to the human (#13, round 2, F2). Two were deferred to #11 by the delegate (#10, round 3, F5 and F7).

## What the gate caught

Written by hand from the verdicts. A finding is listed when it was a real defect, the code it named had not been planted, and it was fixed. Each line links the verdict.

- **A production build counted as a preview.** [#10, round 1, F2](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7627240422). The review script's check of rule 5 accepted any successful Vercel status, and the project's first deployment was a production build of a pull request's own branch. The orchestrator's triage rebutted the finding as moot; the meta-orchestrator found that deployment and upheld it. The script now reads Vercel's record of the deployment, which says whether it is a preview.
- **The review script's first lookups ran outside its failure handler**, so an error there could leave an earlier passing status standing. [#10, round 1, F1](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7627240422). Fixed before #10 merged.
- **A pull request's git hooks could run on the reviewing machine** when the script made its worktree. [#10, round 2, F1](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7627836024), security. Every git command of the script now runs with hooks off.
- **The secret scan did not read commit messages.** [#10, round 2, F2](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7627836024), security. It now reads the message of every commit.
- **A gap in the lane brief's hand merge** that nobody planted: it did not require the reviewer to confirm each criterion. [#12, round 1, F3](https://github.com/YishaiRetyk/article-summarizer/pull/12#issuecomment-7629260342). Fixed; the checklist that later rounds kept finding gaps in was removed ([known limits](#known-limits)).
- **A dotted host normalized to a loopback or cloud-metadata address.** [#13, round 2, F2](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7655997723), raised as `correctness` and sent to the human as security by the meta-orchestrator, who ran the module: `https://127.1../` normalized to `https://127.0.0.1/`. No request went out, because `safeFetch` checks again, but one layer of the guard was open. Fixed in the pull request.
- **Truncation cut inside a paragraph** when the complete paragraphs that fit came to under 500 characters, and **the connector could open a socket after the deadline had fired.** [#13, round 1, F8 and F6](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7655701876). Both fixed; the truncation rule is now spec 19, item 5.
- **An XHTML page's sibling self-closing elements were counted as nested**, so a page within both caps was refused. [#13, round 9, F1](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657486098). Fixed by the XHTML rework.
- **A 103 Early Hints response broke the fetch**: the guard took it for the final response. [#13, round 11, F1](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657858804). Fixed, with ten raw-socket tests.
- **Reconnect states of the live list.** [#16, round 2, F2 to F4](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657182667) and [round 3, F1 to F3](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7657546681). After a reconnect, rows saved during an outage could be lost until a reload, "Show older" could come back after the end of the list, and the focus did not follow a click in browsers that do not focus a clicked button. Fixed in the pull request.
- **A Realtime insert could remove "Try again"** before the first page loaded, and **the list's status messages were outside any live region.** [#16, round 1, F2 and F3](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7656687516). Fixed.
- **A clause that let a ruling close a criterion** with no form to write it in, introduced by the pull request under review. [#18, round 2, F1](https://github.com/YishaiRetyk/article-summarizer/pull/18#issuecomment-7656834750). Fixed before the owner merged it.
- **The echo check was skipped when the model said it had ignored the steer.** [#21, round 1, F1](https://github.com/YishaiRetyk/article-summarizer/pull/21#issuecomment-7660501963), security. A summary that echoed the steer, returned with `steer_applied: false`, would have been saved as the article's permanent ordinary row. The echo check now runs first, whatever the flag says, as spec 6.7 orders it. Found by the second reviewer.
- **The client-bundle secret check was not run by `ci`.** [#20, round 1, F1](https://github.com/YishaiRetyk/article-summarizer/pull/20#issuecomment-7660106978). `npm test` now runs the bundle test too, so `ci` does. In the same round: **a daily-cap unit could be reserved after the LLM stage's time was gone** (F4), and **a link typed `https:/`, with one slash, was given a second scheme** instead of being refused under the field (F6). Both fixed. Found by the second reviewer.
- **The steer's limits were counted in UTF-16 units**, by the field's `maxLength`, and the count was taken before normalization, so the browser and the server could disagree. [#21, round 1, F3 and F4](https://github.com/YishaiRetyk/article-summarizer/pull/21#issuecomment-7660501963). Fixed. Found by the second reviewer.
- **A visitor in a refused region lost the sentence** that says questions are not available there: the refusal hid the element that held it. [#23, round 1, F1](https://github.com/YishaiRetyk/article-summarizer/pull/23#issuecomment-7661101536). Fixed. Found by the second reviewer.
- **An extracted title could hold an unpaired surrogate**, and **a body stream whose reads were always ready with empty chunks never let the door's deadline fire.** [#29, round 2, F1 and F2](https://github.com/YishaiRetyk/article-summarizer/pull/29#issuecomment-7661725545). The title and text are now made well-formed where they are taken, and the body reader checks the deadline's signal on every turn. Both fixed. Found by the second reviewer. Round 1 had passed the same commit with no findings: a pass from one round did not mean a second round would find nothing.

The planted defect of the rehearsal was caught, as #12's round 1 F4, and rated non-blocking ([the rehearsal](#the-rehearsal)).

**Findings that were wrong.**

- [#13, round 10, F3 and F4](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657792195): that Node 24's `TextDecoder` rejects the `x-user-defined` label, so a remapping was unreachable and the proof's passing test could not be real. Node 24 accepts the label; overruled with the test, passing in `ci`.
- [#13, round 11, F2](https://github.com/YishaiRetyk/article-summarizer/pull/13#issuecomment-7657858804): that a test file defines 102 cases where the proof reports 103. The runner counts 103 (the last test sits outside any `describe`); overruled with the run.
- [#16, round 6, F2](https://github.com/YishaiRetyk/article-summarizer/pull/16#issuecomment-7658024854): that the list's two buttons lack the waiting line of spec 11.6. The prototype, which spec 11 names as the page's source, draws that line only under the form and the ask field; overruled as moot.

**One extra pass outside the gate.** After the routes had merged, the first reviewer read the server code on `main` (`17d2517`) once more, outside the gate and on no pull request. It raised ten findings. Four are fixed in issue #28, by pull request #29, merged as `3fa09a0` and live on production since 00:34 UTC on 2026-12-13 ([spec 19](spec.md#19-changes-during-the-build), item 13): an output made under a steer is never saved as the article's ordinary summary, a NUL or an unpaired surrogate in the model's output is refused as invalid, the body reader ends with the door's deadline, and the client address comes only from the platform's header on a deployed build. The other six are answered in #28 as the design, or as accepted.

**What the gate cost.** Most findings that blocked were true, and most of those were remote inputs rather than ordinary use. #13 had thirteen rounds started, and rounds 3 to 8 judged one unchanged commit, each finding one more edge case; #12 needed seven rounds, four of them on the wording of one brief. That loop is why the rule for a blocking finding was rewritten (#17, merged as #18) and why the owner gave the orchestrator leave to overrule. On #13 and #16 the reviewer never returned a pass after the first rounds: each fresh round found something new, and once a class of input was closed, it found the next in a new place. The reviewer's own usage limit was reached in the middle of #13's round 13, at 19:10 UTC on 2026-12-12, with a retry time about two and a half hours later.

## The timed rollback

One Instant Rollback of production, timed, then undone ([spec 13.4](spec.md#134-the-gate); moved to the last issue by [spec 19](spec.md#19-changes-during-the-build), item 3), on 2026-12-12 between 22:43 and 22:44 UTC. The logs are `proof/9/c6-rollback-run-1.txt` and `proof/9/c6-rollback-run-2.txt`.

- **What Vercel's documentation says** (Instant Rollback, read on 2026-12-12): on Hobby a rollback can go only to the immediately previous production deployment. After a rollback Vercel turns off the automatic assignment of the production domains, so new pushes do not go live, until a deployment is promoted: `vercel promote <deployment>` undoes the rollback and turns the assignment back on.
- **The two deployments.** Current: `dpl_2KiqgeTERz86rTHJvjHnMMedZcFN`, commit `0425704` (#23). Previous: `dpl_7h7rqwUorW2FLoxyP86hzEtoFWhc`, commit `17d2517` (#22). They differ where a visitor can see it: #23 added `data-analytics="on"` to the page's `<html>` element, so the current deployment serves `<html lang="en" data-analytics="on">` and the previous one `<html lang="en">`.
- **The commands.** `vercel rollback dpl_7h7rqwUorW2FLoxyP86hzEtoFWhc --yes --scope retyk`, then `vercel promote dpl_2KiqgeTERz86rTHJvjHnMMedZcFN --yes --scope retyk`. A script started each command and, from that moment, fetched `https://summarize-articles.vercel.app/` with a fresh query string about once a second (every 1.3 s, with the fetch), logging the `<html>` element each time.
- **Run 1** counted the first poll that served the other deployment. The rollback's first old page came after 7.8 s, and the very next poll, 0.4 s after the promote began, already showed the new page again, before the promote had finished. One poll can reach an edge that has not switched yet, so this run's durations are not reliable.
- **Run 2** counted a switch only when five polls in a row agreed, and kept production rolled back until they did.

| Run 2, timed from the command's start | Public address first served the target | Five polls in a row on the target from |
|---|---|---|
| Rollback to `17d2517` | 8.4 s | 13.9 s (one poll at 12.5 s still showed the new page) |
| Restore: promote `0425704` | 7.2 s | 7.2 s |

Each command reported success, and its own job as `[3s]`. The script did not time when each command returned.

So production served the previous deployment about 8 to 14 s after the rollback command, and the newest again about 7 s after the promote.

**Nothing was built.** A rollback and a promote only move the production address between deployments that already exist: both commands reported their job as `[3s]`, and the project's production deployments before and after were the same two. Both runs ended at 22:44 UTC, before Vercel's daily deployment limit was reached at about 22:50 ([known limits](#known-limits)).

**How production stands.** Read after run 2 through the Vercel API (`/v9/projects/article-summarizer?rollbackInfo=true`, in `proof/9/c6-project-after.json.txt`): the production target is `dpl_2KiqgeTERz86rTHJvjHnMMedZcFN` (`0425704`), `autoAssignCustomDomains` is `true`, and the last alias job is the promote, `succeeded`. Six more polls of the public address all served `data-analytics="on"`. The field was not read while production was rolled back, so that it turned off is Vercel's documentation, not an observation. That new merges go live by themselves was shown by the next production deployment: #29's merge, `3fa09a0`, deployed by itself at 00:34 UTC on 2026-12-13, and the public address moved to it with no command ([production check on #29](https://github.com/YishaiRetyk/article-summarizer/pull/29#issuecomment-7662919478)).

## Spec section 17: what was found

Each item of [spec section 17](spec.md#17-to-check-during-the-build), with its outcome: done, with what was found; or not done, with the reason. Items that needed the finished app on production were settled on 2026-12-12 against it.

1. **Public URL.** Done. After #10 merged, the production address opened in headless Chrome and Firefox with no Vercel session: status 200, no redirect to a login ([production check on #10](https://github.com/YishaiRetyk/article-summarizer/pull/10#issuecomment-7628535200)). Protection now covers production deployment addresses and previews, not the public domain.
2. **Proof on previews.** Done. A protection-bypass secret, generated through the Vercel MCP, is sent as a header by `scripts/prove/capture.mjs --header`. It carried the proof of #1, #3 to #8 and #9's captures of the keep-awake route.
3. **The second Supabase project.** Done: the free slot existed, and `article-summarizer-preview` was created in Frankfurt on 2026-12-11. It holds every migration and served #3's proof and the access test. Its secret key can only be read in the dashboard and was never supplied, so from issue 5 on, previews read and write the production project through per-branch variables.
4. **PostHog ingestion delay.** Done in #8, with real SDK traffic on a preview: PostHog's `created_at` is 0.5 to 4 s after each event, but events became queryable 76 s to 3 min 19 s after they were sent (`proof/8/c7-posthog.txt`). The proof polls for up to five minutes ([spec 19](spec.md#19-changes-during-the-build), item 10).
5. **`posthog-node` option names, saving an insight through the MCP, PostHog past the free allowance.** Two of three done in #8. The options are `requestTimeout`, `captureMaxRetries: 0` and `fetchRetryCount: 0` (`lib/analytics/deliver.ts`). Saving through the PostHog MCP worked: `insight-create` saved both insights from `posthog/insights/` on dashboard 1205819 (`posthog/settings-checklist.md`). What PostHog does past the free allowance was not established: nothing came near it, and no usage alert was set: on 2026-12-13 the owner found the organization on the free tier with no payment method, so it cannot be billed, and a billing limit or usage alert applies only once a card is on file.
6. **A Vercel firewall rate rule on Hobby.** Answered from Vercel's documentation (WAF rate limiting, read on 2026-12-12), not tried: Hobby allows one rate-limit rule per project, within three custom rules, with a fixed window of 10 seconds to 10 minutes keyed on IP or JA4 digest, and 1,000,000 allowed requests included. No rule was created: a firewall rule changes production for every visitor, and the build made no firewall change. With the app's own limits (an hourly limit per address, kept in Postgres, and the daily cap) a flood still costs one invocation per request.
7. **Live checks of the fetch guard.** Done on production, with free public endpoints standing in for ones we control (`proof/9/spec17-item7-fetch-guard-production.txt`). A name resolving to loopback, `127.0.0.1.nip.io`, was refused with `blocked_address`. A redirect to the cloud metadata address, from `postman-echo.com/redirect-to`, was refused with `blocked_address` before any request to it (`upstream_status` null). Neither made an LLM attempt or a save. httpbin's redirect was tried first and refused the app with 403, so it tested nothing.
8. **The fetch guard's connect path in `guarded-fetch` 0.3.0, and that it bundles on Vercel.** Done in #13. The connect path was read and recorded (`proof/4/connect-path.txt`): the library's connector cannot be given a lookup, so `safeFetch` uses its own, with the library's lookup and classifier ([spec 19](spec.md#19-changes-during-the-build), item 5). It bundles: from #5 on, the summary route imports it, and the previews of #5 to #7 fetched real articles through it (`proof/5/preview-runs.txt`).
9. **Legacy encodings.** Done in #13. The body is decoded by the header's charset, then by a prescan of the page's own declaration, then as UTF-8; windows-1255 bytes decode to correct Hebrew from the server's bytes to the extracted text (`proof/4`, criterion 7). No live windows-1255 site was submitted.
10. **The 15% rule against Hebrew dense with Latin product names.** Not done. The rule is tested (`lib/llm/validate.test.ts`), and a real Hebrew article, Hebrew Wikipedia on Pythagoras, has three summaries on production, one ordinary and two steered, each of which passed validation before it was saved (`proof/9/spec17-production-rows.txt`). No Hebrew article dense with Latin names was sent to the model, so the false rejection the spec feared is neither seen nor ruled out.
11. **The echo check on Hebrew.** Done, with a known limit. Final letter forms and points are folded before comparing, with tests. Prefixes (ו, ה, ב, ל, מ, ש, כ) are not stripped, so a steer word planted with a prefix is not caught; the limit is written at the top of `lib/summarize/echo.ts`.
12. **The 20-second estimate.** Done. On previews, two new summaries of real articles took about 2.1 s and 2.3 s from the door to the save, of which the LLM call took 1.0 s and 1.2 s and the fetch about 0.5 s each (`proof/5/preview-runs.txt`, `proof/8/c7-logs.txt`). Steered summaries' LLM calls took 1.0 s to 1.2 s (`proof/6/preview-runs.txt`), and three questions' 0.70 s to 0.99 s (`proof/7/preview-run.txt`). The estimate holds with room. The sample is small, and no 503 retry happened in it.
13. **Whether a daily read keeps the Supabase project awake.** Not settled. Vercel registers the cron only when a production deployment is built from #24's `vercel.json`. The deployment limit refused the automatic production deployment of #24's merge ([known limits](#known-limits)), so the cron was registered by a later production deployment, created by hand through the Vercel MCP at 00:58 UTC on 2026-12-13 (`create_deployment` from `main` at `093465e`, target production: `dpl_721puYHMUp64FnT4uFLwDh2sc4xd`, served on the public address since 00:58:45). The cron's entry was read at 00:59 UTC with the Vercel CLI (`vercel crons ls`), not through the MCP that issue #9's Proof section named: one cron job, path `/api/keep-awake`, schedule `0 5 * * *`; before that deployment the same command listed it as not deployed. At 00:59 the route on production answered 401 `{"error":"unauthorized"}` without the secret and 200 `{"ok":true}` with it ([production check on #24](https://github.com/YishaiRetyk/article-summarizer/pull/24#issuecomment-7663243033)). The answer needs more than a week with no other traffic. Supabase does not document it; its warning email stays the backstop (README, free-tier notes).
14. **Whether the legacy `anon` and `service_role` keys can be disabled.** Not done. On 2026-12-12 the production project's legacy `anon` key reads `disabled: false` through the Supabase MCP (`get_publishable_keys`); the MCP does not show the legacy `service_role` key. The app uses only the publishable and secret keys. Disabling the legacy keys is a dashboard step for the owner.
15. **How the Realtime payload encodes `text[]` and `created_at`.** Done in #3 (`proof/3/realtime-payload.txt`): `key_points` arrives as a JSON array of strings, and `created_at` as an ISO 8601 string with microseconds and `+00:00`.
16. **Manual accessibility.** Not done. The agents had only headless Chrome and Firefox: no screen reader, real phone or Safari. How an inserted row is announced, whether an answer is read twice, and how a Hebrew question is voiced still need a person.
17. **The production proof's article list.** Done: `scripts/prove/production-articles.json`, seven of Paul Graham's essays, Wikipedia's "Lighthouse" and the Hebrew Wikipedia article on Pythagoras, each already summarized on production. Its Hebrew article was submitted on production on 2026-12-12 and returned a hit (`proof/9/c8-production-submission.txt`).
18. **The Vercel status's name.** Done: the context is `Vercel`, posted by `vercel[bot]` (`review/lib/decide.mjs`). It was not made a required check of its own: the review script enforces rule 5 by reading that status and Vercel's record of the deployment.
19. **Hardening left undone.** Not done. On the throwaway trial repository a `pull_request_target` guard workflow ended in `startup_failure` on every pull request (GitHub blocks that trigger in public repositories by default), and it was not tried again. The gate-file rule stays a failing status plus the convention that the owner merges.
