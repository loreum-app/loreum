import { ServiceUnavailableException } from "@nestjs/common";
import type { Tx } from "../audit/record-snapshot";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * Transactions that call Stripe while they hold a lock keep a database
 * connection for as long as Stripe takes to answer. This many run at a time
 * in one process, so that a slow Stripe leaves the rest of the connection
 * pool (10 by default) to the requests that don't need it.
 */
const MAX_AT_ONCE = 3;
/**
 * The most of them that requests from people and the hourly job take, which
 * leaves one for Stripe's events: Stripe stops waiting for an answer after a
 * few seconds, and what customers paid for depends on them.
 */
const MAX_OTHERS = 2;
/** How long a transaction waits for its turn before its request is refused. */
const MAX_WAIT_MS = 15_000;
// Stripe is called while the transaction holds the subscription's lock. A
// transaction that outlasts this is undone; the next event or check about the
// subscription then saves what Stripe did.
const OPTIONS = { maxWait: 10_000, timeout: 60_000 };

interface Turn {
  key: string;
  fromStripe: boolean;
  start: () => void;
}

/**
 * Runs the transactions that must hold a lock while Stripe is called. The
 * lock is what keeps an account from paying twice: between reading what
 * Stripe has and changing it, no other request may change it. A database
 * lock can't be lost while a request to Stripe is still under way, as one
 * with an expiry time could be.
 */
export class StripeTransactions {
  /** The accounts or subscriptions whose transactions run now. */
  private readonly running = new Set<string>();
  /** How many of them aren't for an event from Stripe. */
  private others = 0;
  private readonly waiting: Turn[] = [];

  constructor(private prisma: PrismaService) {}

  /**
   * `key` is the account or subscription the work locks. Its transactions
   * run one at a time: they would only wait for each other's lock, each
   * with a connection another account could use. `fromStripe` is for work on
   * an event that Stripe sent.
   */
  async run<T>(
    key: string,
    work: (tx: Tx) => Promise<T>,
    { fromStripe = false }: { fromStripe?: boolean } = {},
  ): Promise<T> {
    await this.takeTurn(key, fromStripe);
    try {
      return await this.prisma.$transaction(work, OPTIONS);
    } finally {
      this.running.delete(key);
      if (!fromStripe) this.others -= 1;
      this.startNext();
    }
  }

  private async takeTurn(key: string, fromStripe: boolean): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const turn: Turn = {
        key,
        fromStripe,
        start: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(turn), 1);
        reject(
          new ServiceUnavailableException(
            "Billing is busy just now. Try again in a moment.",
          ),
        );
      }, MAX_WAIT_MS);
      this.waiting.push(turn);
      this.startNext();
    });
  }

  /** Starts the first in line that has a place and nothing running for its account. */
  private startNext(): void {
    if (this.running.size >= MAX_AT_ONCE) return;
    const index = this.waiting.findIndex(
      ({ key, fromStripe }) =>
        !this.running.has(key) && (fromStripe || this.others < MAX_OTHERS),
    );
    if (index === -1) return;
    const [next] = this.waiting.splice(index, 1);
    this.running.add(next!.key);
    if (!next!.fromStripe) this.others += 1;
    next!.start();
  }
}
