/**
 * The limits of the LLM call, its validation and the summary route's time budget, in one place.
 * lib/limits.ts holds those of the URL, the fetch and extraction. "Characters" are code points,
 * as Postgres counts them in `char_length`.
 */

/** Spec 8.3 rule 3: the takeaway is 1 to 240 characters. */
export const MAX_TAKEAWAY_CHARS = 240;
/** Spec 8.3 rule 3: exactly three key points. */
export const KEY_POINT_COUNT = 3;
/** Spec 8.3 rule 3: each key point is 1 to 200 characters. */
export const MAX_KEY_POINT_CHARS = 200;
/** Spec 8.3 rule 5: in a right-to-left article, the least share of right-to-left letters per field. */
export const MIN_RTL_SHARE_PER_FIELD = 0.15;
/** Spec 8.2: the title is cut to this many characters before it goes into a prompt. */
export const MAX_PROMPT_TITLE_CHARS = 200;

/** Spec 8.4: an answer is at most 400 characters. */
export const MAX_ANSWER_CHARS = 400;

/** Spec 8.2 and Appendix B. */
export const MAX_OUTPUT_TOKENS = 1_024;
/** Spec 8.2 and 6.10: one attempt. */
export const ATTEMPT_TIMEOUT_MS = 20_000;
/** Spec 6.10: the LLM stage, across attempts. */
export const LLM_STAGE_MS = 30_000;
/** Spec 8.2: three attempts at most. */
export const MAX_ATTEMPTS = 3;
/** Spec 8.2: the waits before the first and the second retry of a 500 or a 503. */
export const UNAVAILABLE_RETRY_DELAYS_MS = [1_500, 3_000] as const;
/** Spec 8.2: one retry for output that is empty or fails validation. */
export const INVALID_OUTPUT_RETRIES = 1;
/** Spec 6.11: `llm_busy` is sent with `Retry-After: 60`. */
export const LLM_BUSY_RETRY_AFTER_SECONDS = 60;

/** Spec 6.1: the request body, at most 4 KB. */
export const MAX_BODY_BYTES = 4_096;
/** Spec 6.8: new summaries per IP per hour. */
export const SUMMARIES_PER_IP_PER_HOUR = 10;
/** Spec 6.10: the internal deadline, passed down as an abort signal. */
export const REQUEST_DEADLINE_MS = 55_000;
/** Spec 6.10: door, lookup and limits. */
export const DOOR_LOOKUP_LIMITS_MS = 3_000;
/** Spec 6.10: one reservation. */
export const RESERVATION_MS = 1_000;
/** Spec 9.2: the most article texts kept; the oldest beyond this are deleted after a save. */
export const MAX_STORED_TEXTS = 3_000;
/** Spec 6.10: one save, retried once. Also the budget of the prune that follows it. */
export const SAVE_MS = 3_000;
/**
 * `Retry-After` for `service_unavailable` and `save_failed`, which the spec sends with a 503
 * but gives no figure for ("Try again shortly"). The builder's reading.
 */
export const SHORTLY_RETRY_AFTER_SECONDS = 30;

/** Spec 7.2: questions per IP per hour, on their own counter. */
export const QUESTIONS_PER_IP_PER_HOUR = 20;
/** Spec 7.2: the follow-up route's internal deadline (its LLM stage is LLM_STAGE_MS). */
export const FOLLOW_UP_DEADLINE_MS = 35_000;
