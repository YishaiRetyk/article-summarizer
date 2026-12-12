/** Thrown when a stage's budget runs out. */
export class StageTimeout extends Error {}

/** Runs `work` with a signal that fires when the stage's budget or the parent runs out. */
export async function withinBudget<T>(
  ms: number,
  parent: AbortSignal,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(ms)]);
  const expired = new Promise<never>((_resolve, reject) => {
    const fire = () => reject(new StageTimeout());
    if (signal.aborted) fire();
    else signal.addEventListener('abort', fire, { once: true });
  });
  expired.catch(() => {});
  return Promise.race([work(signal), expired]);
}
