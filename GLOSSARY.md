# Article summarizer

The language of the article summarizer project: the app, and the agent pipeline that builds it.

## Language

### Pipeline

**Lane**:
A set of issues owned by one orchestrator, chosen so that lanes rarely touch the same files.
_Avoid_: Track, stream, workstream

**Meta-orchestrator**:
The single agent session that watches every lane and rules on escalations. It exists only once issues and lanes exist.
_Avoid_: Lead, manager, supervisor

**Orchestrator**:
An agent session that owns one lane. It directs authors and writes no code itself.
_Avoid_: Lead agent, coordinator

**Author**:
A subagent that implements one issue on one branch.
_Avoid_: Worker, coder, implementer

**Reviewer**:
The model, from a different vendor than the author, that judges a pull request.
_Avoid_: Critic, judge, second model

**Gate**:
The set of required checks a pull request must pass before it is merged.
_Avoid_: Pipeline (the pipeline is the whole flow; the gate is its last step)

**Verdict**:
The reviewer's pass or fail on a pull request, with its findings.
_Avoid_: Review result, score

**Finding**:
One defect claimed in a verdict, with a severity and a failure scenario. A blocking finding fails the verdict.
_Avoid_: Comment, issue (an issue is a unit of work)

**Triage**:
The orchestrator's disposition of each finding: fix, rebut or defer.
_Avoid_: Response, reply

**Ruling**:
The meta-orchestrator's decision on a rebutted finding or a deferred blocking finding.
_Avoid_: Re-judgement, override, waiver

**Context pack**:
The facts and pointers handed to the reviewer with a pull request.
_Avoid_: Prompt, hints, briefing

**Proof**:
Evidence, named in the issue before work starts, that an acceptance criterion is met on a deployed build.
_Avoid_: Demo, verification, screenshot (a screenshot is one kind of proof)

**Review pack**:
Everything handed to the reviewer for one verdict: the context pack, the diff, the proof and any rulings.
_Avoid_: Prompt, bundle (the context pack is one part of it)

**Round**:
One verdict on a pull request and the triage that answers it.
_Avoid_: Iteration, cycle, pass

**Gate file**:
A file that defines the gate itself. A pull request that changes one is merged by the human, never automatically.
_Avoid_: Protected file, config

**Proof manifest**:
The list, kept with the proof, that names the evidence for each acceptance criterion.
_Avoid_: Index, checklist, report

**Brief**:
A one-off document that starts the meta-orchestrator or an orchestrator.
_Avoid_: Prompt, command (a command is a procedure that repeats)

### App

**Article**:
The web page at a URL, as fetched and extracted. Its extracted text is kept privately, one per URL, so follow-up questions can read it.
_Avoid_: Post, page content, document

**Summary**:
The saved result for one URL and steer: the page's title, a takeaway and three key points. Never changed.
_Avoid_: Entry, item, record, cache (the table is not a cache)

**Submission**:
One request to summarise a URL, ending in a Summary, new or existing, or in a failure. It is not stored.
_Avoid_: Job, task, request (when the visitor's act is meant)

**URL**:
Always the normalised form of what the visitor pasted, which decides whether two submissions are the same article.
_Avoid_: URL key, canonical URL (the page's own canonical tag is ignored), raw URL

**Takeaway**:
The one sentence that opens a Summary.
_Avoid_: Headline, TL;DR

**Key point**:
One of the exactly three statements under the takeaway.
_Avoid_: Bullet, highlight

**Steer**:
An optional short note from the visitor saying what the summary should emphasise or whom it is for. It cannot change facts.
_Avoid_: Prompt, instruction, focus note

**Echo check**:
The test, made without the LLM, that a steered summary has taken no words from its steer.
_Avoid_: Word check, plant check, filter

**Follow-up**:
One question a visitor asks about a saved summary's article. Its answer is shown only to that visitor and is not saved.
_Avoid_: Chat, conversation, Q&A

**Notice**:
The line under the form that says what becomes public and what is sent to the LLM's provider.
_Avoid_: Disclaimer, banner, terms

**Visitor**:
Anyone using the page. There are no accounts.
_Avoid_: User, account

**Hit**:
A submission answered from the saved summary for the same URL and steer, without fetching or calling the LLM.
_Avoid_: Cache hit, duplicate

**Attempt**:
One call to the LLM, for a summary or for a follow-up answer. A submission or a question may make up to three.
_Avoid_: Request (a request is the whole submission), try

**Daily cap**:
The most attempts the app allows in one Pacific-time day, set below the LLM's own free quota.
_Avoid_: Quota (the quota is Google's), budget

**Daily share**:
The part of the daily cap that follow-up questions may use, so that summaries always keep the rest.
_Avoid_: Question quota, sub-cap

**Counter**:
One count for one key and one time window, behind every limit.
_Avoid_: Bucket, quota row

**Per-IP limit**:
The most new summaries one network address may ask for in an hour. Hits do not count. Follow-up questions have their own hourly limit.
_Avoid_: Rate limit (both limits are rate limits), throttle
