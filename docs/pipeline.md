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

- **One lane**, which holds all nine issues.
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
| 1, 4                                               | The `ci` check, required by the ruleset and pinned to GitHub Actions as its source. Its one job, in `.github/workflows/ci.yml`, runs the secret scan, the check that `AGENTS.md` is a byte copy of `CLAUDE.md`, lint, typecheck and the tests. The secret scan reads the history three times: as patches, as every version of every file that is not text, and as the message of every commit.                                                                                                                                                                                                                          |
| 2, 3, 7                                            | The `cross-model-review` commit status, required by the ruleset. The review script sets it from the reviewer's output: it passes only when the verdict is `pass`, no finding is blocking, and the verdict marks exactly the issue's numbered criteria, each met and with its evidence accepted. For rule 7 the script also counts: the linked issue must have a Proof section, and the manifest must exist and hold, for each criterion, an entry that names evidence. Whether the evidence shows what the criterion says is the reviewer's to judge, and the reviewer holds the manifest to the issue's Proof section. |
| 5, 6                                               | The review script, which posts a failing status when either does not hold. Rule 5 counts only a preview: the status that Vercel itself posted on the commit must say success, and Vercel's record of the deployment that the status links to, read with `vercel inspect`, must say it is a preview and ready. Rule 6: the pull request is not from another repository, and it closes exactly one issue, of this repo.                                                                                                                                                                                                   |
| The reviewer was shown what it judged              | The review script. The status fails when a file other than the generated lockfile or a file that is not text was left out of the review pack, or when the size and SHA-256 of a file that is not text could not be read; when the description has no context pack, or the context pack has no line that names the spec sections, or it names a section the spec does not have; and when the head commit, the description, the issue link or the issue's criteria changed while the review ran.                                                                                                                          |
| No private term                                    | The review script, when the environment variable `PRIVATE_TERMS_FILE` names the denylist: a pull request whose added lines or changed file names hold a term from it gets a failing status and is not reviewed. What the refusal posts and prints is itself checked against the denylist first, and gives way to a code, or to nothing. With the variable unset, the script says that the check was skipped.                                                                                                                                                                                                            |
| Squash only, linear history, pull request required | The ruleset, whose definition is committed as `.github/rulesets/main-gate.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Gate changes merged by the human                   | The review script. For a pull request that changes a gate file (any file under `.github/workflows/`, `review/` or `.github/rulesets/`) it still runs the reviewer and posts the verdict, then posts a failing status that says why, so the pull request cannot auto-merge. Who then merges it with `--admin` is convention, not mechanism; on this build the owner delegated that merge to the orchestrator.                                                                                                                                                                                                            |
| No agent merges directly or bypasses a check       | Convention. Only the repository admin can bypass, in pull-request mode. On this build the delegated merge of a pull request that changes a gate file is the one exception.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Who posted a status or a comment                   | Convention: everything is posted under the human's login and signed by role. The review script counts a verdict or a ruling only when the comment's author is the repo's owner or a collaborator.                                                                                                                                                                                                                                                                                                                                                                                                                       |

**The review script** is `node review/run.mjs <pull request number>`. The orchestrator calls it, and never types a verdict or sets the status itself. It is run from a checkout of `main`, so that a pull request cannot change the script that judges it, and it stops with a failing status when `review/` in that checkout differs from `origin/main`. The reviewer's instructions, the verdict schema and the project rules are read from `origin/main` too. The pull request that added the gate is the one exception: for it the script ran from its own branch with `--bootstrap`, which reads the three from the working tree and which the script refuses once `main` has the gate. The script sets the status to pending, runs the reviewer read-only in a temporary checkout of the pull request's head commit, with the user's own Codex configuration ignored, posts the verdict, and then sets the status on the commit reviewed. Every git command of the script runs with hooks off, so no hook that a pull request brings runs on the machine. Any error on the way sets a failing status on that commit; only when the script cannot learn the commit at all is nothing posted.

## Known limits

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
