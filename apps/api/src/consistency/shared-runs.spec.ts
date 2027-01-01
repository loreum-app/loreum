import { describe, expect, it } from "vitest";
import { SharedRuns } from "./shared-runs";

const settle = () => new Promise(setImmediate);

/** Runs that go on until they are told to end, in the order they started. */
function sharedRuns() {
  const runs = new SharedRuns<string>();
  const started: {
    world: string;
    end: (result: string) => void;
    fail: () => void;
    unwanted: AbortSignal;
  }[] = [];
  return {
    started,
    ask: (world = "saltmere", signal?: AbortSignal) => {
      const answer = runs.join(
        world,
        (unwanted) =>
          new Promise((end, reject) => {
            const fail = () => reject(new Error("The check failed."));
            started.push({ world, end, fail, unwanted });
          }),
        signal,
      );
      answer.catch(() => {});
      return answer;
    },
  };
}

describe("Shared runs", () => {
  it("gives everyone who asks during a run the answer of one later run", async () => {
    const { ask, started } = sharedRuns();
    const first = ask();
    await settle();
    const [second, third] = [ask(), ask()];
    await settle();
    expect(started).toHaveLength(1);

    started[0]!.end("before the edit");
    await settle();
    expect(started).toHaveLength(2);
    started[1]!.end("after the edit");

    expect(await Promise.all([first, second, third])).toEqual([
      "before the edit",
      "after the edit",
      "after the edit",
    ]);
  });

  it("doesn't make one world wait for another", async () => {
    const { ask, started } = sharedRuns();
    void ask("saltmere");
    void ask("reach");
    await settle();

    expect(started.map(({ world }) => world)).toEqual(["saltmere", "reach"]);
  });

  it("starts the next run after one that failed", async () => {
    const { ask, started } = sharedRuns();
    const failing = ask();
    await settle();
    const next = ask();
    started[0]!.fail();
    await expect(failing).rejects.toThrow("The check failed.");
    await settle();
    started[1]!.end("checked");

    expect(await next).toBe("checked");
  });

  it("calls a run off only when the last person who waits has gone", async () => {
    const { ask, started } = sharedRuns();
    const [mira, ravi] = [new AbortController(), new AbortController()];
    const answers = [
      ask("saltmere", mira.signal),
      ask("saltmere", ravi.signal),
    ];
    await settle();
    expect(started).toHaveLength(1);

    mira.abort();
    await expect(answers[0]).rejects.toThrow("The request was closed.");
    expect(started[0]!.unwanted.aborted).toBe(false);

    ravi.abort();
    await expect(answers[1]).rejects.toThrow("The request was closed.");
    expect(started[0]!.unwanted.aborted).toBe(true);
  });

  it("leaves out a run that everyone gave up on before it started", async () => {
    const { ask, started } = sharedRuns();
    void ask();
    await settle();
    const gone = new AbortController();
    void ask("saltmere", gone.signal);
    gone.abort();
    await settle();
    const staying = ask();
    started[0]!.end("first");
    await settle();

    expect(started).toHaveLength(2);
    started[1]!.end("second");
    expect(await staying).toBe("second");
  });
});
