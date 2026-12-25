import { ServiceUnavailableException } from "@nestjs/common";

/** Scans that run at one time in this process, and that wait for a turn. */
const RUNNING = 2;
const WAITING = 20;

export const SCAN_BUSY =
  "Many texts are being searched right now. Try again in a moment.";

/** Lets a few scans of whole worlds run at a time; the others wait. */
export class ScanTurns {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  async run<T>(scan: () => Promise<T>): Promise<T> {
    if (this.running < RUNNING) this.running++;
    else if (this.waiting.length < WAITING) {
      // Whoever finishes hands its turn over, so `running` stays as it is.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else throw new ServiceUnavailableException(SCAN_BUSY);
    try {
      return await scan();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}
