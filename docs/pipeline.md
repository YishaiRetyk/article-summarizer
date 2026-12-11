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
    s7 -->|"rebut or defer"| ruling
    ruling -->|"upheld"| fix
    ruling -->|"overruled: settled in the next run"| s6
    fix -->|"new commit"| s2
    ci -->|"green"| s8
    review -->|"green"| s8
    s8 --> s9 --> s10
```

Two checks block the merge: `ci` and `cross-model-review`. The ruleset requires both, so auto-merge does not merge a pull request until both are green on its head commit.

A verdict is answered by a triage, which gives every finding one disposition. `fix` sends the finding back to an author; the fix is a new commit, a new commit has no `cross-model-review` status, and the flow returns to step 2. `rebut` and `defer` put the label `escalated:meta` on the pull request, and the finding waits for a ruling by the meta-orchestrator. An upheld finding stays open until it is fixed. An overruled finding is closed: the review script hands the ruling to the reviewer as settled in its next run.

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
- **The meta-orchestrator** is a separate agent session, started only when a finding is rebutted or deferred, so the party that rules is never the party that triaged.
- **GitHub holds all state:** every decision between agents is a label, a comment or a check.
- Agents act under the owner's login and sign their comments with their role, and the review status is posted under that login.

The two briefs, the one-off documents that start the meta-orchestrator and the lane's orchestrator, are [`briefs/meta-orchestrator.md`](briefs/meta-orchestrator.md) and [`briefs/lane.md`](briefs/lane.md).

## What was delegated for this build

For this build, a one-day run, the owner delegated two things to the orchestrator:

1. Approving each issue's acceptance criteria and proof.
2. Merging pull requests that change a gate file, by hand with `--admin`.

So on this build an "Approved" comment signed "orchestrator" is the delegated approval, not the owner's own review, and no line of the app was reviewed by the owner before it merged.

What was not delegated, and not weakened:

- The reviewer is still another vendor's model.
- No author reviews its own work.
- The orchestrator writes no code.
- A ruling comes from a session that did not triage.

## Messages

The formats of [spec 13.5](spec.md#135-messages) and [13.6](spec.md#136-proof), as the review script and the two commands read and write them.

### Labels

| Label             | On             | Means                                                                        |
| ----------------- | -------------- | ---------------------------------------------------------------------------- |
| `approved`        | An issue       | Its numbered acceptance criteria and its proof are approved; work may start. |
| `escalated:meta`  | A pull request | It waits for a ruling by the meta-orchestrator.                              |
| `escalated:human` | A pull request | It waits for the human.                                                      |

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
- `defer`, with the issue opened for it: the finding is real and belongs to other work.

A verdict with no finding still gets a triage: the first line, then `No findings.` When a criterion is marked not met, or its evidence not accepted, and no finding says why, the triage adds the line `- criterion <number>: fix`. Rebut and defer escalate to the meta-orchestrator: the pull request is labelled `escalated:meta`.

### Ruling

A comment by the meta-orchestrator, one per escalated finding. It holds the finding's id; `upheld` or `overruled`; the basis, which is `scope`, `moot` or `test`; an answer to the finding's failure scenario; and, for `test`, the passing test of that scenario. Its first line starts with `**Ruling**`, and the `Test:` line is there only for the basis `test`:

```
**Ruling** (meta-orchestrator), on round N, commit <sha>

- F2: overruled, basis: test
  <the answer to the finding's failure scenario>
  Test: <the passing test of that scenario>
```

- The meta-orchestrator rules freely on scope and mootness.
- It overrules a `correctness` finding only when a passing test of the reviewer's failure scenario is attached.
- It never overrules a `security` finding: that is fixed, or sent to the human.
- A ruling is passed to the reviewer as settled in the next run. An overruled finding is closed. An upheld finding stays open until it is fixed.

### Caps

Three rounds without a green check escalate to the meta-orchestrator. Two further rounds after its ruling escalate to the human.

### Review pack

Assembled by the review script for one run, and fed to the reviewer on standard input. After a heading that names the pull request and its head commit, it holds, in this order: the reviewer's instructions and the project rules (`AGENTS.md`), both as they are on `main`; the context pack; the text of every spec section the context pack names, as it is at the head commit; the numbered acceptance criteria of the linked issue; the rulings so far, as settled; the changed-file list; the proof manifest with its text evidence, and its screenshots attached as images; the files changed since the commit the manifest names; and the diff, one block per changed file.

The generated lockfile, `package-lock.json`, is named with its line counts and not included. A changed file that is not text is named with its size and SHA-256 and not included. The pack is at most 1,500,000 bytes. When the rest does not fit, the diff of a file or a text file of the proof is left out, the pack says so in its place, and the status fails.

### Proof manifest

`proof/<issue number>/manifest.json`, written by `/prove`. Every path in it starts at the root of the repo, and every screenshot has a text version the reviewer can read.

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

Proof captured against the preview is committed under `proof/<issue number>/` on the pull request's branch; after the commit the manifest names, only proof files may change. Proof captured against production is not committed: the manifest and the text evidence are posted as one comment on the merged pull request, with the first line `**Proof on production** (orchestrator), commit <sha>`.

## What enforces each rule

Required to merge ([spec 13.4](spec.md#134-the-gate)):

1. Lint, typecheck and tests pass.
2. No blocking finding from the reviewer.
3. The reviewer confirms each acceptance criterion of the linked issue.
4. The secret scan is clean.
5. The Vercel preview build succeeded.
6. The pull request comes from the repo itself and links exactly one issue.
7. The proof manifest covers every criterion and the reviewer accepts the evidence.

The table is that of spec 13.4, with each row said as the code has it. The rows "The reviewer was shown what it judged" and "No private term" are not rows of the spec's table: they hold further conditions of the review script, some from the text of spec 13.4 and the rest from the code in `review/lib/`.

| Rule                                               | Enforced by                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 4                                               | The `ci` check, required by the ruleset and pinned to GitHub Actions as its source. Its one job, in `.github/workflows/ci.yml`, runs the secret scan, the check that `AGENTS.md` is a byte copy of `CLAUDE.md`, lint, typecheck and the tests.                                                                                                                                                                        |
| 2, 3, 7                                            | The `cross-model-review` commit status, required by the ruleset. The review script sets it from the reviewer's output: it passes only when the verdict is `pass`, no finding is blocking, and the verdict marks exactly the issue's numbered criteria, each met and with its evidence accepted.                                                                                                                       |
| 5, 6                                               | The review script, which posts a failing status when either does not hold. Rule 5 counts only a preview: the status that Vercel itself posted on the commit must say success, and Vercel's record of the deployment that the status links to, read with `vercel inspect`, must say it is a preview and ready. Rule 6: the pull request is not from another repository, and it closes exactly one issue, of this repo. |
| The reviewer was shown what it judged              | The review script. The status fails when a file other than the generated lockfile or a file that is not text was left out of the review pack; when the description has no context pack, or the context pack has no line that names the spec sections, or it names a section the spec does not have; and when the head commit, the issue link or the issue's criteria changed while the review ran.                    |
| No private term                                    | The review script, when the environment variable `PRIVATE_TERMS_FILE` names the denylist: a pull request whose added lines or changed file names hold a term from it gets a failing status and is not reviewed. With the variable unset, the script says that the check was skipped.                                                                                                                                  |
| Squash only, linear history, pull request required | The ruleset, whose definition is committed as `.github/rulesets/main-gate.json`.                                                                                                                                                                                                                                                                                                                                      |
| Gate changes merged by the human                   | The review script. For a pull request that changes a gate file (any file under `.github/workflows/`, `review/` or `.github/rulesets/`) it still runs the reviewer and posts the verdict, then posts a failing status that says why, so the pull request cannot auto-merge. Who then merges it with `--admin` is convention, not mechanism; on this build the owner delegated that merge to the orchestrator.          |
| No agent merges directly or bypasses a check       | Convention. Only the repository admin can bypass, in pull-request mode. On this build the delegated merge of a pull request that changes a gate file is the one exception.                                                                                                                                                                                                                                            |
| Who posted a status or a comment                   | Convention: everything is posted under the human's login and signed by role. The review script counts a verdict or a ruling only when the comment's author is the repo's owner or a collaborator.                                                                                                                                                                                                                     |

**The review script** is `node review/run.mjs <pull request number>`. The orchestrator calls it, and never types a verdict or sets the status itself. It is run from a checkout of `main`, so that a pull request cannot change the script that judges it, and it stops with a failing status when `review/` in that checkout differs from `origin/main`. The reviewer's instructions, the verdict schema and the project rules are read from `origin/main` too. The pull request that added the gate is the one exception: for it the script ran from its own branch with `--bootstrap`, which reads the three from the working tree and which the script refuses once `main` has the gate. The script sets the status to pending, runs the reviewer read-only in a temporary checkout of the pull request's head commit, with the user's own Codex configuration ignored, posts the verdict, and then sets the status on the commit reviewed. Any error on the way sets a failing status on that commit; only when the script cannot learn the commit at all is nothing posted.

## Known limits

- **The reviewer sees only the review pack** ([spec 19](spec.md#19-changes-during-the-build), item 1). On the build machine its sandbox cannot run a shell command, so it cannot open a file of the checkout.
- **`cross-model-review` is a commit status posted under the owner's login,** and the ruleset accepts it from any source. That the review script set it, and that no session typed it, rests on convention.
- **Gate changes are merged by hand, by convention.** The failing status keeps such a pull request from auto-merging; nothing mechanical decides who then merges it with `--admin`.
- **A ruleset edit does not re-evaluate a waiting pull request.** That takes a new status event.

## The rehearsal

The rehearsal ([spec 13.4](spec.md#134-the-gate)) runs on the pull request that adds this document, with auto-merge armed. Each row is one blocked state of that pull request: the commit that caused it, the run or comment that shows the block, and the commit that cleared it.

| Blocked state                                                      | What was done                       | The commit                          | What blocked (link)                 | The commit that cleared it          |
| ------------------------------------------------------------------ | ----------------------------------- | ----------------------------------- | ----------------------------------- | ----------------------------------- |
| A failing test blocks                                              | to be recorded during the rehearsal | to be recorded during the rehearsal | to be recorded during the rehearsal | to be recorded during the rehearsal |
| A planted defect is caught by the reviewer and blocks              | to be recorded during the rehearsal | to be recorded during the rehearsal | to be recorded during the rehearsal | to be recorded during the rehearsal |
| Proof that does not show its criterion is refused, and that blocks | to be recorded during the rehearsal | to be recorded during the rehearsal | to be recorded during the rehearsal | to be recorded during the rehearsal |
