/**
 * The shapes of `POST /api/follow-up` (spec 7), shared by the route and the page. Types only, and
 * nothing that reads the server's environment, so the page may import it.
 */
import type { FollowUpFailureCode } from './errors';

/** The request body. `distinctId` and `sessionId` come with issue #8. */
export type FollowUpRequest = {
  summaryId: string;
  question: string;
  distinctId?: string;
  sessionId?: string;
};

/**
 * 200, with `Cache-Control: no-store`. When the article does not answer, `answered` is false,
 * `text` is empty (the model's text is discarded) and the page shows its own sentence.
 */
export type FollowUpSuccess = {
  answer: { text: string; answered: boolean; language: string };
  requestId: string;
};

/** Every failure. `retryAfterSeconds` comes with every 429 and 503. */
export type FollowUpFailureBody = {
  error: {
    code: FollowUpFailureCode;
    message: string;
    requestId: string;
    retryAfterSeconds?: number;
  };
};
