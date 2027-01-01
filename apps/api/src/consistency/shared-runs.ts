import { clientGone } from "../common/utils/until-client-leaves";

interface Run<T> {
  result: Promise<T>;
  /** Requests that still want the result. */
  waiting: number;
  unwanted: AbortController;
}

/**
 * Lets requests for the same work share one run of it, with one run for a key
 * at a time. A request never joins a run that has started: what that run has
 * read may be older than the change its person just saved. It joins the next
 * one, which starts when the running one ends.
 */
export class SharedRuns<T> {
  /** For each key, the run that hasn't started yet. */
  private readonly next = new Map<string, Run<T>>();
  /** For each key, settles when the last run asked for has ended. */
  private readonly ended = new Map<string, Promise<void>>();

  /**
   * `work` gets a signal that fires once nobody waits for it any more.
   * `signal` fires when this request's client has gone away.
   */
  async join(
    key: string,
    work: (unwanted: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw clientGone();
    const run = this.next.get(key) ?? this.schedule(key, work);
    run.waiting++;
    try {
      return await unlessGone(run.result, signal);
    } finally {
      run.waiting--;
      if (run.waiting === 0) {
        run.unwanted.abort();
        this.forget(key, run);
      }
    }
  }

  private schedule(
    key: string,
    work: (unwanted: AbortSignal) => Promise<T>,
  ): Run<T> {
    const unwanted = new AbortController();
    const result = (this.ended.get(key) ?? Promise.resolve()).then(() => {
      this.forget(key, run);
      if (unwanted.signal.aborted) throw clientGone();
      return work(unwanted.signal);
    });
    const run: Run<T> = { result, waiting: 0, unwanted };
    this.next.set(key, run);

    const ended = result
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        if (this.ended.get(key) === ended) this.ended.delete(key);
      });
    this.ended.set(key, ended);
    return run;
  }

  private forget(key: string, run: Run<T>): void {
    if (this.next.get(key) === run) this.next.delete(key);
  }
}

/** The result, or a refusal as soon as the client has gone away. */
function unlessGone<T>(result: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return result;
  return new Promise<T>((resolve, reject) => {
    const leave = () => reject(clientGone());
    signal.addEventListener("abort", leave, { once: true });
    result
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", leave));
  });
}
