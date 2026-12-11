# Article summarizer

A visitor pastes an article's URL; a server route fetches the page, asks the LLM for a summary and saves it; the page lists every saved summary. Next.js 16.5 (App Router, TypeScript strict) on Vercel, Supabase Postgres, Gemini, PostHog. This file points to the source of truth and does not replace it. `AGENTS.md` is a byte copy of it: after any edit run `cp CLAUDE.md AGENTS.md`; `npm run check:agents` checks it.

## Commands

| To          | Run                                                    |
| ----------- | ------------------------------------------------------ |
| Install     | `npm ci`                                               |
| Run locally | `npm run dev`, then open http://localhost:3000         |
| Lint        | `npm run lint` (`npm run format` fixes the formatting) |
| Typecheck   | `npm run typecheck`                                    |
| Test        | `npm test`                                             |
| Build       | `npm run build`                                        |

## Invariants (spec section 4)

- Free tiers only, the LLM included.
- No secret in the client. The browser holds only the Supabase URL, the Supabase publishable key and the PostHog project token.
- Every write goes through a server route with the Supabase secret key. The browser only reads.
- Schema changes only as migration files.
- No auth. There are no accounts; a visitor is anyone with the page open.
- Node 24.x. Route handlers run on the Node.js runtime: no `runtime` export. `headers()` and `params` are async.

## Read before changing

| Before changing                                                    | Read                                                                                                |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Anything                                                           | Your issue and the sections of `docs/spec.md` it names. `GLOSSARY.md`: use its terms word for word. |
| A call to a Next.js API                                            | That version's own docs in `node_modules/next/dist/docs/`, not memory.                              |
| A route, the fetch, a limit, an event                              | Spec sections 6 (summary route), 7 (follow-up route), 9.3 (counters) and 10 (events).               |
| The LLM call, a prompt, validation                                 | Spec section 8 and Appendix A. The prompts and schemas are exact text.                              |
| A table, a function, access                                        | Spec section 9. The SQL shapes are exact text.                                                      |
| The page                                                           | Spec section 11 and `docs/prototype/page.html`. The page's sentences are exact text.                |
| An environment variable                                            | `.env.example`, which fixes the names.                                                              |
| A gate file (`.github/workflows/`, `review/`, `.github/rulesets/`) | Spec 13.4. Only when your issue is about the gate; the human merges it.                             |
| A pull request's description, a verdict, triage, proof             | Spec 13.5 and 13.6; `/triage-review` and `/prove`.                                                  |

## Verify

- `npm run lint && npm run typecheck && npm test && npm run build` all exit 0.
- Behaviour gets its test first: Vitest, with no network and no LLM (spec section 15).
- A criterion is met only when its proof, named in the issue, is captured on a deployed build with `/prove`.
