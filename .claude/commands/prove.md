---
description: Capture the proof of a pull request against its preview, or against production after the merge (spec 13.6)
argument-hint: <pull request number> [production]
disable-model-invocation: true
---

Capture **proof** for pull request `$1`. With `production` as the second argument, capture it against production after the merge; otherwise against the pull request's preview. Arguments: `$ARGUMENTS`.

Proof is evidence, named in the issue before work starts, that an acceptance criterion is met on a deployed build. Capture what the issue's Proof section names, and nothing it does not.

1. **Find the target.** Read the pull request's head commit and the one issue it closes (`gh api graphql`, fields `headRefOid` and `closingIssuesReferences`). Call the issue's number N. Read the issue's acceptance criteria and its Proof section. Through the Vercel MCP, find the deployment of that commit (preview) or the current production deployment, and wait until it is ready. Its URL is the target.
2. **Capture each page** the proof names, in Chrome and in Firefox: `node scripts/prove/capture.mjs --url <target> --browser chrome --viewport 1280x900 --out proof/N/<name>-chrome`, and the same with `firefox`. Each run writes `<name>-<browser>.png` and its text version `<name>-<browser>.txt`, and prints the URL reached and the HTTP status. A preview sits behind Vercel's login, and the header `x-vercel-protection-bypass` opens it: add `--header "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET"`, with the value in the environment, never in a file of the repo or in anything the capture saves. Add `?proof=1` to the URL of any page that sends events.
3. **Check what the issue's proof asks for, and only that.** Save each result as a text file under `proof/N/`.
   - The saved row, through the Supabase MCP: `supabase-preview` for a preview, `supabase` for production.
   - The events, through the PostHog MCP, by the run's `request_id`. Change the query on every poll: an identical query is answered from cache.
   - The logs, through the Vercel MCP.
   - Before a preview run, delete the proof row and that URL's stored text through the Supabase MCP, so the save is fresh. A production run submits an article from the committed list, accepts a 201 or a hit, and deletes nothing.
4. **Write `proof/N/manifest.json`** with exactly these fields.
   - `issue` and `pull_request`: numbers. `commit`: the commit the proof was captured against. `target`: the deployment's URL. `environment`: `preview` or `production`. `captured_at`: ISO 8601.
   - `entries`: one per acceptance criterion, none missing. Each has `criterion` (its number), `shows` (one sentence: what the evidence shows) and `evidence`, a list of `{ kind, path, text_path?, browser? }`. `kind` is `screenshot`, `text` or `query`. `text_path` is required for a screenshot. Every path starts at the root of the repo.
5. **Hand it over.**
   - Preview: commit `proof/N/` to the pull request's branch and push. After the commit the manifest names, only proof files may change; if code changed, capture again.
   - Production: commit nothing. Post the manifest and the text evidence as one comment on the merged pull request, with the first line `**Proof on production** (orchestrator), commit <sha>`.

If a criterion's proof cannot be captured, say which one and why. Never write an entry for evidence that does not exist.
