# Article summarizer

A small web app, built to a take-home brief. A visitor pastes an article's link; a server route fetches the page and asks an LLM for a summary; the link and the summary are saved, and the page lists every saved summary. Next.js on Vercel, Supabase Postgres, Gemini and PostHog, on free tiers only.

So far the repo holds the skeleton of the app and the gate that every pull request passes through. What gets built, and how, is in the [build spec](docs/spec.md). The project's terms are in the [glossary](GLOSSARY.md).
