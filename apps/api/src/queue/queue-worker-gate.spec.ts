import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { QueueWorkerGate, type GatedWorker } from "./queue-worker-gate";

/** A worker that records what the gate asked of it. */
function fakeWorker() {
  const calls: string[] = [];
  let finishActiveJobs: () => void = () => {};
  let pauseRequested: () => void = () => {};
  const pauseCalled = new Promise<void>((resolve) => {
    pauseRequested = resolve;
  });
  const processor: GatedWorker = {
    worker: {
      resume: async () => {
        calls.push("resume");
      },
      // Like BullMQ's, pause resolves once the worker's active jobs finish.
      pause: () => {
        calls.push("pause");
        pauseRequested();
        return new Promise<void>((resolve) => {
          finishActiveJobs = resolve;
        });
      },
    },
  };
  return {
    processor,
    calls,
    pauseCalled,
    finishActiveJobs: () => finishActiveJobs(),
  };
}

describe("QueueWorkerGate", () => {
  let dir: string;
  let liveSlotFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "worker-gate-"));
    liveSlotFile = path.join(dir, "live-slot");
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("starts every worker at startup when the API is not deployed in slots", async () => {
    const a = fakeWorker();
    const b = fakeWorker();
    const gate = new QueueWorkerGate(null, [a.processor, b.processor]);

    await gate.onApplicationBootstrap();

    expect(a.calls).toEqual(["resume"]);
    expect(b.calls).toEqual(["resume"]);
    expect(gate.state).toBe("running");
  });

  it("starts the workers of the live slot", async () => {
    await writeFile(liveSlotFile, "green\n");
    const w = fakeWorker();
    const gate = new QueueWorkerGate({ slot: "green", liveSlotFile }, [
      w.processor,
    ]);

    await gate.sync();

    expect(w.calls).toEqual(["resume"]);
    expect(gate.state).toBe("running");
  });

  it("leaves the workers of the idle slot stopped", async () => {
    await writeFile(liveSlotFile, "blue\n");
    const w = fakeWorker();
    const gate = new QueueWorkerGate({ slot: "green", liveSlotFile }, [
      w.processor,
    ]);

    await gate.sync();

    expect(w.calls).toEqual([]);
    expect(gate.state).toBe("paused");
  });

  it("reports pausing until active jobs finish when its slot stops being live", async () => {
    await writeFile(liveSlotFile, "blue");
    const w = fakeWorker();
    const gate = new QueueWorkerGate({ slot: "blue", liveSlotFile }, [
      w.processor,
    ]);
    await gate.sync();

    await writeFile(liveSlotFile, "green");
    const pausing = gate.sync();
    await w.pauseCalled;
    expect(gate.state).toBe("pausing");

    w.finishActiveJobs();
    await pausing;
    expect(gate.state).toBe("paused");
    expect(w.calls).toEqual(["resume", "pause"]);
  });

  it("resumes the workers when a rollback makes its slot live again", async () => {
    await writeFile(liveSlotFile, "blue");
    const w = fakeWorker();
    const gate = new QueueWorkerGate({ slot: "blue", liveSlotFile }, [
      w.processor,
    ]);
    await gate.sync();
    await writeFile(liveSlotFile, "green");
    const pausing = gate.sync();
    await w.pauseCalled;
    w.finishActiveJobs();
    await pausing;

    await writeFile(liveSlotFile, "blue");
    await gate.sync();

    expect(w.calls).toEqual(["resume", "pause", "resume"]);
    expect(gate.state).toBe("running");
  });

  it("runs the workers while no live slot has been named", async () => {
    const w = fakeWorker();
    const gate = new QueueWorkerGate({ slot: "blue", liveSlotFile }, [
      w.processor,
    ]);

    await gate.sync();

    expect(w.calls).toEqual(["resume"]);
    expect(gate.state).toBe("running");
  });

  it("keeps running workers running when the live-slot file cannot be read", async () => {
    await writeFile(liveSlotFile, "blue");
    const w = fakeWorker();
    const gate = new QueueWorkerGate({ slot: "blue", liveSlotFile }, [
      w.processor,
    ]);
    await gate.sync();

    // A directory in the file's place makes reading it fail with EISDIR.
    await rm(liveSlotFile);
    await mkdir(liveSlotFile);
    await gate.sync();

    expect(w.calls).toEqual(["resume"]);
    expect(gate.state).toBe("running");
  });
});
