import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { COLLAB_FRAGMENT } from "@loreum/types";
import { MarkdownBusy, MarkdownThread } from "./markdown-thread";
import type { ReadTask, WriteTask } from "./markdown-worker";

/** A text that takes about a second to write as Markdown, or longer. */
function slowTask(name: string, repeats = 12_000): ReadTask {
  const document = new Y.Doc();
  const words = new Y.XmlText(name + "<!-- ".repeat(repeats));
  const block = new Y.XmlElement("paragraph");
  block.insert(0, [words]);
  document.getXmlFragment(COLLAB_FRAGMENT).insert(0, [block]);
  const state = Y.encodeStateAsUpdate(document);
  return {
    kind: "read",
    states: [state],
    base: { text: "", sections: null },
    tables: true,
    newIds: [],
    liveVector: Y.encodeStateVectorFromUpdate(state),
  };
}

/** A text too long for the main thread that takes a few milliseconds. */
function ordinaryTask(name: string): WriteTask {
  const text = `${name} says the tide comes in. `.repeat(200);
  return { kind: "write", written: { text, sections: null } };
}

const tooDeep: WriteTask = {
  kind: "write",
  written: { text: `${"> ".repeat(3_000)}deep`, sections: null },
};

describe("MarkdownThread", () => {
  let thread: MarkdownThread;

  afterEach(() => thread.onModuleDestroy());

  it("converts other people's texts while one person's slow texts wait", async () => {
    thread = new MarkdownThread();
    const finished: string[] = [];
    const slow = ["1", "2", "3", "4"].map((name) =>
      thread
        .convert(slowTask(name), ["hostile"])
        .then(() => finished.push(`slow ${name}`)),
    );
    const others = ["Dana", "Ravi", "Mira"].map((name) =>
      thread
        .convert(ordinaryTask(name), [name])
        .then(() => finished.push(name)),
    );

    await Promise.all([...slow, ...others]);

    expect([...finished.slice(0, 3)].sort()).toEqual(["Dana", "Mira", "Ravi"]);
    expect(finished.slice(3)).toEqual(["slow 1", "slow 2", "slow 3", "slow 4"]);
  }, 60_000);

  it("keeps a thread free for people who used little, however many wait with slow texts", async () => {
    thread = new MarkdownThread();
    const finished: string[] = [];
    const people = ["a", "b", "c"];
    thread.littleUseMs = 200;
    // Each has used the threads already.
    await Promise.all(
      people.map((name) => thread.convert(slowTask(`${name}0`), [name])),
    );
    const slow = people.flatMap((name) =>
      ["1", "2"].map((text) =>
        thread
          .convert(slowTask(name + text), [name])
          .then(() => finished.push("slow")),
      ),
    );

    await thread.convert(ordinaryTask("Dana"), ["Dana"]);
    finished.push("Dana");
    await Promise.all(slow);

    expect(finished.indexOf("Dana")).toBe(0);
  }, 60_000);

  it("converts the text of the person who used least first, though it was asked for later", async () => {
    thread = new MarkdownThread();
    thread.littleUseMs = Infinity;
    const finished: string[] = [];
    await thread.convert(slowTask("Dana"), ["Dana"]);
    // Both threads are taken, and the second for longer than all the rest.
    const others = [
      thread.convert(slowTask("a"), ["a"]),
      thread.convert(slowTask("b", 20_000), ["b"]),
    ];

    await Promise.all(
      ["Dana", "Ravi"].map((name) =>
        thread
          .convert(ordinaryTask(name), [name])
          .then(() => finished.push(name)),
      ),
    );
    await Promise.all(others);

    expect(finished).toEqual(["Ravi", "Dana"]);
  }, 60_000);

  it("answers at once for a text that failed before", async () => {
    thread = new MarkdownThread();
    thread.taskMs = 300;
    const slow = slowTask("slow");
    const convert = () => thread.convert(slow, ["Dana"]);
    await expect(convert()).rejects.toMatchObject({ reason: "too-complex" });

    const started = performance.now();
    await expect(convert()).rejects.toMatchObject({ reason: "too-complex" });

    expect(performance.now() - started).toBeLessThan(100);
  });

  it("tries a text that took too long again after a while", async () => {
    thread = new MarkdownThread();
    thread.taskMs = 300;
    thread.forgetTimeoutMs = 0;
    const slow = slowTask("slow");
    await expect(thread.convert(slow, ["Dana"])).rejects.toMatchObject({
      reason: "too-complex",
    });
    thread.taskMs = 25_000;

    await expect(thread.convert(slow, ["Dana"])).resolves.toMatchObject({
      separated: [],
    });
  }, 30_000);

  it("calls a text too complex only for the time its thread worked, not for what it waited for a processor", async () => {
    thread = new MarkdownThread();
    thread.taskMs = 300;
    thread.waitMs = 600;
    const starved = vi
      .spyOn(Worker.prototype, "cpuUsage")
      .mockResolvedValue({ user: 0, system: 0 });
    const slow = slowTask("slow");
    await expect(thread.convert(slow, ["Dana"])).rejects.toBeInstanceOf(
      MarkdownBusy,
    );
    starved.mockRestore();
    thread.taskMs = 25_000;
    thread.waitMs = 60_000;

    await expect(thread.convert(slow, ["Dana"])).resolves.toMatchObject({
      separated: [],
    });
  }, 30_000);

  it("converts a text once for everyone who asks at the same time", async () => {
    thread = new MarkdownThread();
    const slow = slowTask("slow");

    const [hers, his] = await Promise.all([
      thread.convert(slow, ["Dana"]),
      thread.convert(slow, ["Ravi"]),
    ]);

    expect(his).toBe(hers);
  }, 30_000);

  it("refuses more waiting texts of one person than the limit, and still takes another's", async () => {
    thread = new MarkdownThread();
    thread.waitingPerPerson = 2;
    const waiting = ["1", "2", "3"].map((name) =>
      thread.convert(slowTask(name), ["hostile"]),
    );

    await expect(
      thread.convert(slowTask("4"), ["hostile"]),
    ).rejects.toBeInstanceOf(MarkdownBusy);
    await thread.convert(ordinaryTask("Dana"), ["Dana"]);
    await Promise.all(waiting);
  }, 30_000);

  it("fails what waits, and starts nothing more, once it is stopped", async () => {
    thread = new MarkdownThread();
    const waiting = ["1", "2"].map((name) =>
      thread.convert(slowTask(name), ["Dana"]).catch((error: Error) => error),
    );

    await thread.onModuleDestroy();

    for (const answer of await Promise.all(waiting)) {
      expect(answer).toBeInstanceOf(MarkdownBusy);
    }
    await expect(
      thread.convert(slowTask("3"), ["Dana"]),
    ).rejects.toBeInstanceOf(MarkdownBusy);
  });

  it("reports a text nested too deeply as too complex", async () => {
    thread = new MarkdownThread();
    await expect(thread.convert(tooDeep, ["Dana"])).rejects.toMatchObject({
      reason: "too-complex",
    });
  });
});
