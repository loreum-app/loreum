import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

/** The part of the connection pool that searches may hold at one time. */
const POOL_SHARE = 0.3;
/** Searches of one person that run at one time. */
const RUNNING_PER_PERSON = 2;
/** Searches of one person that run or wait: as many as they may ask in a second. */
const PER_PERSON = 8;
/** Searches that wait in this process, and how long one does. */
const WAITING = 30;
const WAIT_MS = 5_000;

export const SEARCH_BUSY =
  "Many searches are running right now. Try again in a moment.";
export const TOO_MANY_SEARCHES =
  "Too many searches at once. Wait for the earlier ones, then try again.";

/** What nobody reads: whoever asked has closed the request. */
export const SEARCH_CANCELLED = "The search was cancelled.";
/** nginx's status for a request that its client closed. */
const CLIENT_CLOSED_REQUEST = 499;

export const searchCancelled = () =>
  new HttpException(SEARCH_CANCELLED, CLIENT_CLOSED_REQUEST);

interface Waiting {
  person: string;
  start: () => void;
}

/**
 * Lets a few searches of this process read the index at a time, and the
 * others wait. Each holds a database connection while it reads, and a search
 * for a common word can take seconds, so without this some impatient typing
 * would leave no connection for the rest of the app.
 */
@Injectable()
export class SearchTurns {
  private readonly limit: number;
  private readonly running = new Map<string, number>();
  private waiting: Waiting[] = [];

  constructor(prisma: PrismaService) {
    this.limit = Math.max(
      1,
      Math.floor(prisma.connectionPoolSize * POOL_SHARE),
    );
  }

  /**
   * Runs `search` when it is `person`'s turn. One that is still waiting when
   * `signal` fires gives up its place, so the searches that someone typed
   * past don't count against the one they want.
   */
  async run<T>(
    person: string,
    search: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw searchCancelled();
    await this.turn(person, signal);
    try {
      return await search();
    } finally {
      const left = this.runningOf(person) - 1;
      if (left) this.running.set(person, left);
      else this.running.delete(person);
      this.startNext();
    }
  }

  private runningOf(person: string): number {
    return this.running.get(person) ?? 0;
  }

  private mayStart(person: string): boolean {
    const total = [...this.running.values()].reduce((sum, n) => sum + n, 0);
    return total < this.limit && this.runningOf(person) < RUNNING_PER_PERSON;
  }

  private start(person: string): void {
    this.running.set(person, this.runningOf(person) + 1);
  }

  private async turn(person: string, signal?: AbortSignal): Promise<void> {
    // Whoever waits already couldn't start either, so nobody is passed over.
    if (this.mayStart(person)) return this.start(person);
    const own = this.waiting.filter((other) => other.person === person).length;
    if (own + this.runningOf(person) >= PER_PERSON) {
      throw new HttpException(TOO_MANY_SEARCHES, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (this.waiting.length >= WAITING) {
      throw new ServiceUnavailableException(SEARCH_BUSY);
    }
    await new Promise<void>((resolve, reject) => {
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
      };
      const leave = (error: HttpException) => {
        settle();
        this.waiting = this.waiting.filter((other) => other !== entry);
        reject(error);
      };
      const cancel = () => leave(searchCancelled());
      const entry: Waiting = {
        person,
        start: () => {
          settle();
          this.start(person);
          resolve();
        },
      };
      const timer = setTimeout(
        () => leave(new ServiceUnavailableException(SEARCH_BUSY)),
        WAIT_MS,
      );
      signal?.addEventListener("abort", cancel);
      this.waiting.push(entry);
    });
  }

  /** Starts those who waited longest and may start now. */
  private startNext(): void {
    this.waiting = this.waiting.filter((entry) => {
      if (!this.mayStart(entry.person)) return true;
      entry.start();
      return false;
    });
  }
}
