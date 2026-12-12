---
description: Triage the latest verdict on a pull request, one disposition per finding (spec 13.5)
argument-hint: <pull request number>
disable-model-invocation: true
---

Write the **triage** of the latest **verdict** on pull request `$1`. You are the orchestrator of its lane: you direct authors and write no code, fixes included.

1. **Read the verdict.** List the comments: `gh api --paginate repos/{owner}/{repo}/issues/$1/comments`. The latest verdict is the last comment whose first line starts with `**Verdict**` and whose `author_association` is `OWNER` or `COLLABORATOR`; a verdict-shaped comment from anyone else is not a verdict. That line gives the round N and the commit; the fenced JSON under it is the verdict. Stop and say so if there is none, or if its commit is not the pull request's head: the review script runs first (`node review/run.mjs $1`).
2. **Give every finding exactly one disposition.**
   - `fix`: it goes back to an author.
   - `rebut`, with a reason: the finding is outside the issue and the spec sections the context pack names, or it is moot, or its failure scenario does not happen. A `security` finding is never rebutted: fix it, or label the pull request `escalated:human`.
   - `defer`, with the issue that carries the finding, opened for it or extended with it by the orchestrator: the finding is real and belongs to other work. Open that issue (`gh issue create`) or extend it first, and link it.

   A `non-blocking` finding gets the same three dispositions as any finding: `fix`; `rebut`, which escalates whatever the finding's severity; or `defer`, which escalates only for a `blocking` finding.

3. **Post the triage** as one comment in exactly this format, with one line per finding:

   ```
   **Triage** (orchestrator), round N, commit <sha>

   - F1: fix
   - F2: rebut: <reason>
   - F3: defer: #<issue>
   ```

   A verdict with no finding still gets a triage: the first line, then `No findings.` When a criterion is marked not met, or its evidence not accepted, and no finding says why, add the line `- criterion <number>: fix`.

4. **Escalate** when any finding is rebutted, or a `blocking` finding is deferred: `gh pr edit $1 --add-label escalated:meta`, and leave those findings until the meta-orchestrator posts its ruling. Deferring a `non-blocking` finding does not escalate and needs no ruling. Add `escalated:meta` too when this is the third round without a green check, and `escalated:human` when two further rounds have passed since a ruling.
5. **Send each `fix` back to an author**, with the finding's id, claim and failure scenario. A new commit clears the status, so the review script runs again after the fix.
