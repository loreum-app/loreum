/**
 * Lets at most `atOnce` pieces of work use the database at the same time and
 * runs the others in the order they came, so that many rooms leave
 * connections of the pool to ordinary requests. Work must not wait for
 * another turn of the same object: when all of them do, none ends.
 */
export class DatabaseTurns {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly atOnce: number) {}

  async take<T>(work: () => Promise<T>): Promise<T> {
    if (this.running < this.atOnce) this.running += 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await work();
    } finally {
      // The next one gets this turn, so nobody who comes now is before it.
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}
