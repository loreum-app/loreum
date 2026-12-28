import { HttpException, ServiceUnavailableException } from "@nestjs/common";

/** Scans of each kind that run at one time in this process. */
const RUNNING = 2;
/** Scans of each kind that wait for a turn, in all and of one person. */
const WAITING = 20;
const WAITING_OF_ONE = 5;
/** How long a scan may keep other requests waiting, about. */
const SLICE_MS = 15;

export const SCAN_BUSY =
  "Many texts are being searched right now. Try again in a moment.";

/** Thrown to end a scan nobody waits for; the answer reaches no one. */
const clientGone = () => new HttpException("The request was closed.", 499);

export interface ScanRequest {
  /** Whose scan it is. */
  person: string;
  world: string;
  /** It reads every text of the world, and not only those of a few records. */
  wholeWorld: boolean;
  /** Fires when the client has gone away. */
  signal?: AbortSignal;
}

interface Waiting {
  request: ScanRequest;
  start: () => void;
}

/**
 * Lets a few scans run at a time, so that nobody keeps the others waiting. A
 * person has one scan of a kind at a time, and a world is read whole by one.
 * Scans of a few records have turns of their own, so they never wait for the
 * long ones.
 */
export class ScanTurns {
  private readonly running = new Set<ScanRequest>();
  private waiting: Waiting[] = [];

  async run<T>(request: ScanRequest, scan: () => Promise<T>): Promise<T> {
    if (this.mayStart(request)) this.running.add(request);
    else await this.wait(request);
    return this.finish(request, scan);
  }

  /** Runs a scan if it can start at once, and else resolves to null. */
  async runNow<T>(
    request: ScanRequest,
    scan: () => Promise<T>,
  ): Promise<T | null> {
    if (!this.mayStart(request)) return null;
    this.running.add(request);
    return this.finish(request, scan);
  }

  private async finish<T>(
    request: ScanRequest,
    scan: () => Promise<T>,
  ): Promise<T> {
    try {
      return await scan();
    } finally {
      this.running.delete(request);
      this.startNext();
    }
  }

  private mayStart({ person, world, wholeWorld }: ScanRequest): boolean {
    const running = [...this.running].filter(
      (other) => other.wholeWorld === wholeWorld,
    );
    return (
      running.length < RUNNING &&
      running.every(
        (other) =>
          other.person !== person && !(wholeWorld && other.world === world),
      )
    );
  }

  private wait(request: ScanRequest): Promise<void> {
    const alike = this.waiting.filter(
      (other) => other.request.wholeWorld === request.wholeWorld,
    );
    const own = alike.filter(
      (other) => other.request.person === request.person,
    );
    if (alike.length >= WAITING || own.length >= WAITING_OF_ONE) {
      throw new ServiceUnavailableException(SCAN_BUSY);
    }
    const { signal } = request;
    if (signal?.aborted) throw clientGone();
    return new Promise((resolve, reject) => {
      const leave = () => {
        this.waiting = this.waiting.filter((other) => other !== turn);
        reject(clientGone());
      };
      const turn: Waiting = {
        request,
        start: () => {
          signal?.removeEventListener("abort", leave);
          resolve();
        },
      };
      signal?.addEventListener("abort", leave, { once: true });
      this.waiting.push(turn);
    });
  }

  private startNext(): void {
    this.waiting = this.waiting.filter((turn) => {
      if (!this.mayStart(turn.request)) return true;
      this.running.add(turn.request);
      turn.start();
      return false;
    });
  }
}

/**
 * Runs long work in slices, with other requests in between, and ends it when
 * its client has gone away.
 */
export class Slices {
  private started = Date.now();

  constructor(private readonly signal?: AbortSignal) {}

  async run<T>(work: Generator<void, T>): Promise<T> {
    for (;;) {
      const step = work.next();
      await this.pauseIfDue();
      if (step.done) return step.value;
    }
  }

  private async pauseIfDue(): Promise<void> {
    if (this.signal?.aborted) throw clientGone();
    if (Date.now() - this.started <= SLICE_MS) return;
    await new Promise(setImmediate);
    this.started = Date.now();
  }
}
