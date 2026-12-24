import type { Response } from "express";

/** Ends an export mid-stream: the client left, or time ran out. */
export class ExportStopped extends Error {
  constructor(readonly reason: "client-gone" | "deadline") {
    super(reason);
  }
}

/**
 * Writes to a response, waiting when its buffer is full, but never past the
 * export's deadline: a client that stops reading would otherwise hold an
 * export slot forever.
 */
export class ExportWriter {
  constructor(
    private readonly res: Response,
    private readonly deadline: number,
  ) {}

  async write(chunk: string | Uint8Array) {
    this.check();
    if (this.res.write(chunk)) return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.res.off("drain", done);
        this.res.off("close", done);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, this.deadline - Date.now()));
      this.res.on("drain", done);
      this.res.on("close", done);
    });
    this.check();
  }

  private check() {
    if (this.res.destroyed) throw new ExportStopped("client-gone");
    if (Date.now() >= this.deadline) {
      this.res.destroy();
      throw new ExportStopped("deadline");
    }
  }
}
