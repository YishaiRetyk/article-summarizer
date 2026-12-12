'use client';
// The follow-up column of a row (spec 11.4, 11.6, 11.7), as the prototype's: the label, the
// field, Ask, "Answered from the article only." and "Only you see answers. They aren't saved.";
// then waiting, answered under "You asked: …", not answered, failed, and "Ask another". The
// follow-up itself lives in the page's memory keyed by row id (lib/follow-up/answers.ts); the
// half-typed question lives in this component, which a list update never rebuilds.
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import { pageAnswers, type AnswerStore, type Follow } from '../lib/follow-up/answers';
import {
  ASK_GIVE_UP_AFTER_MS,
  ASK_SENTENCES,
  ASK_SLOW_AFTER_MS,
  askQuestion,
  withinQuestionLimit,
} from '../lib/follow-up/ask';
import { MAX_QUESTION_CHARS } from '../lib/limits';
import { pageRegion, type RegionStore } from '../lib/summaries/region';
import { dirOf } from '../lib/summaries/summary';

/** `region`: set by a regional refusal from either route; it hides every ask field (spec 11.4). */
type FollowUp = { answers: AnswerStore; ask: typeof askQuestion; region: RegionStore };

const FollowUpContext = createContext<FollowUp>({
  answers: pageAnswers,
  ask: askQuestion,
  region: pageRegion,
});

/** Gives the columns another answer store, route and region, for tests. The page uses the defaults. */
export function FollowUpProvider({
  children,
  region = pageRegion,
  ...value
}: Omit<FollowUp, 'region'> & { region?: RegionStore; children: ReactNode }) {
  return (
    <FollowUpContext.Provider value={{ ...value, region }}>{children}</FollowUpContext.Provider>
  );
}

/** Interface text keeps its own language and direction inside a right-to-left row. */
const En = ({ children }: { children: ReactNode }) => (
  <span lang="en" dir="ltr">
    {children}
  </span>
);

export function AskColumn({ id }: { id: string }) {
  const { answers, ask, region } = useContext(FollowUpContext);
  const refused = useSyncExternalStore(region.subscribe, region.getSnapshot, () => false);
  const follow: Follow | undefined = useSyncExternalStore(
    answers.subscribe,
    () => answers.get(id),
    () => undefined,
  );
  const [draft, setDraft] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const out = useRef<HTMLDivElement>(null);
  const refusal = useRef<HTMLParagraphElement>(null);
  const focusAnswer = useRef(false);
  const focusRefusal = useRef(false);
  const focusField = useRef(false);
  const request = useRef<{ controller: AbortController; timers: number[] } | null>(null);

  // Leaving the page stops the timers and the request.
  useEffect(
    () => () => {
      request.current?.timers.forEach((t) => window.clearTimeout(t));
      request.current?.controller.abort();
    },
    [],
  );

  // The focus moves once the answer, or the empty field of "Ask another", is on the page.
  useLayoutEffect(() => {
    if (focusAnswer.current && follow?.s === 'answered') {
      focusAnswer.current = false;
      out.current?.focus();
    }
    if (focusField.current && follow === undefined) {
      focusField.current = false;
      field.current?.focus();
    }
    // A regional refusal hides the form the focus was in: it moves to the refusal's sentence.
    if (focusRefusal.current && follow?.s === 'failed' && follow.refused) {
      focusRefusal.current = false;
      refusal.current?.focus();
    }
  });

  const waiting = follow?.s === 'waiting';
  const answered = follow?.s === 'answered';
  const failed = follow?.s === 'failed';
  /**
   * After a regional refusal from either route every ask field is hidden (spec 11.4). The row
   * whose question was refused keeps its column, with 7.3's sentence in place of the field; every
   * other row's column is hidden.
   */
  const refusedHere = failed && follow.refused === true;

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // One question at a time per row. While waiting, Ask is aria-disabled, keeps the focus, and
    // a second press does nothing.
    if (answers.get(id)?.s === 'waiting') return;
    const question = draft;
    if (question.trim() === '') {
      answers.set(id, { s: 'failed', question, message: ASK_SENTENCES.empty, invalid: true });
      field.current?.focus();
      return;
    }

    answers.set(id, { s: 'waiting', question, slow: false });
    const controller = new AbortController();
    const timers = [
      window.setTimeout(() => {
        const now = answers.get(id);
        if (now?.s === 'waiting') answers.set(id, { ...now, slow: true });
      }, ASK_SLOW_AFTER_MS),
      // The page gives up at 40 s. The client never retries on its own.
      window.setTimeout(() => controller.abort(), ASK_GIVE_UP_AFTER_MS),
    ];
    request.current = { controller, timers };
    const outcome = await ask({ summaryId: id, question }, controller.signal);
    timers.forEach((t) => window.clearTimeout(t));
    request.current = null;
    // When an answer lands, the focus moves to it if it was anywhere in this row's form.
    const inForm = !!form.current && form.current.contains(document.activeElement);
    if (outcome.kind === 'failure' && outcome.code === 'region_unavailable') {
      answers.set(id, {
        s: 'failed',
        question,
        message: outcome.message,
        invalid: false,
        refused: true,
      });
      focusRefusal.current = inForm;
      region.refuse();
      return;
    }
    if (outcome.kind === 'answered' || outcome.kind === 'not_answered') {
      answers.set(id, {
        s: 'answered',
        question,
        language: outcome.language,
        text: outcome.kind === 'answered' ? outcome.text : null,
      });
      focusAnswer.current = inForm;
      return;
    }
    // A failure leaves the form, and the focus, where they were, with the question in the field.
    const message =
      outcome.kind === 'failure'
        ? outcome.message
        : outcome.kind === 'aborted'
          ? ASK_SENTENCES.gaveUp
          : ASK_SENTENCES.offline;
    answers.set(id, {
      s: 'failed',
      question,
      message,
      invalid: outcome.kind === 'failure' && outcome.code === 'invalid_question',
    });
    setDraft(question);
  };

  // "Ask another" restores an empty, focused field and discards the answer.
  const askAnother = () => {
    answers.set(id, undefined);
    setDraft('');
    focusField.current = true;
  };

  return (
    <div className="ask" lang="en" data-s={follow?.s ?? 'idle'} hidden={refused && !refusedHere}>
      <form
        ref={form}
        className="ask-form"
        noValidate
        hidden={answered || refused}
        onSubmit={onSubmit}
      >
        <label htmlFor={`q-${id}`}>
          <En>Ask about this article</En>
        </label>
        <span className="ask-field">
          <input
            ref={field}
            id={`q-${id}`}
            name="q"
            type="text"
            lang=""
            dir="auto"
            autoComplete="off"
            enterKeyHint="send"
            value={draft}
            readOnly={waiting}
            onChange={(e) => setDraft(withinQuestionLimit(e.target.value, MAX_QUESTION_CHARS))}
            aria-invalid={failed && follow.invalid ? true : undefined}
            aria-describedby={`t-${id} h-${id} f-${id}${failed ? ` st-${id}` : ''}`}
          />
        </span>
        <p className="ask-hint" id={`h-${id}`}>
          <En>Answered from the article only.</En>
        </p>
        <button className="ghost" type="submit" aria-disabled={waiting}>
          Ask
        </button>
      </form>
      {/* The status region holds only short lines: the waiting words, "Answer ready." (not
          shown) or a failure. The answer sits outside it, so it is not read twice. */}
      <div className="ask-status" id={`st-${id}`} role="status">
        {waiting ? (
          <p>
            <En>{follow.slow ? ASK_SENTENCES.slow : ASK_SENTENCES.waiting}</En>
          </p>
        ) : answered ? (
          <p className="vh">
            <En>{ASK_SENTENCES.ready}</En>
          </p>
        ) : failed ? (
          <p className="ask-msg" ref={refusal} tabIndex={refusedHere ? -1 : undefined}>
            <En>{follow.message}</En>
          </p>
        ) : null}
      </div>
      <div
        ref={out}
        className="ask-out"
        tabIndex={-1}
        hidden={!answered}
        role={answered ? 'region' : undefined}
        aria-label={answered ? 'Answer' : undefined}
      >
        {answered && (
          <>
            {/* The caption takes the question's own direction; the English label keeps its own. */}
            <p className="ask-q" dir="auto">
              <En>You asked</En>: <span lang={follow.language}>{follow.question}</span>
            </p>
            {follow.text === null ? (
              <p className="ask-a is-none">
                <En>{ASK_SENTENCES.notAnswered}</En>
              </p>
            ) : (
              <p className="ask-a" lang={follow.language} dir={dirOf(follow.language)}>
                {follow.text}
              </p>
            )}
          </>
        )}
      </div>
      {/* The form's own hint goes with the form, so the same line is shown under the answer. */}
      <p className="ask-hint ask-src" hidden={!answered}>
        <En>Answered from the article only.</En>
      </p>
      <div className="ask-foot">
        <span id={`f-${id}`}>
          <En>Only you see answers. They aren&apos;t saved.</En>
        </span>
        {answered && (
          <button className="ghost" type="button" onClick={askAnother}>
            Ask another
          </button>
        )}
      </div>
    </div>
  );
}
