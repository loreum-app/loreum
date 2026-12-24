import { afterEach, describe, expect, it, vi } from "vitest";
import type { SharedRedis } from "../redis/shared-redis";
import { RECORDS_CHANGED_CHANNEL, RecordChanges } from "./record-changes";

function redisWith(publish: () => Promise<number>, ready = true) {
  const spy = vi.fn(publish);
  return {
    spy,
    changes: new RecordChanges({ ready, publish: spy } as never as SharedRedis),
  };
}

const entry = (projectId: string, targetModel: string, targetId: string) => ({
  projectId,
  targetModel,
  targetId,
  operation: "UPDATE" as const,
});

describe("RecordChanges", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends one message per world, naming each changed record once", () => {
    const { changes, spy } = redisWith(async () => 1);

    changes.announce([
      entry("p1", "Entity", "kael"),
      entry("p1", "Entity", "kael"),
      entry("p1", "LoreArticle", "tides"),
      entry("p2", "Scene", "one"),
    ]);

    expect(
      spy.mock.calls.map((call) => {
        const [channel, message] = call as unknown as [string, string];
        return [channel, JSON.parse(message)];
      }),
    ).toEqual([
      [
        RECORDS_CHANGED_CHANNEL,
        {
          projectId: "p1",
          records: [
            { model: "Entity", id: "kael" },
            { model: "LoreArticle", id: "tides" },
          ],
        },
      ],
      [
        RECORDS_CHANGED_CHANNEL,
        { projectId: "p2", records: [{ model: "Scene", id: "one" }] },
      ],
    ]);
  });

  it("sends nothing while Redis is down", () => {
    const { changes, spy } = redisWith(async () => 1, false);

    changes.announce([entry("p1", "Entity", "kael")]);

    expect(spy).not.toHaveBeenCalled();
  });

  it("logs a message Redis refuses and throws nothing", async () => {
    const { changes } = redisWith(async () => {
      throw new Error("Command timed out");
    });
    const warned = vi
      .spyOn(
        (changes as unknown as { logger: { warn(text: string): void } }).logger,
        "warn",
      )
      .mockImplementation(() => undefined);

    changes.announce([entry("p1", "Entity", "kael")]);
    await vi.waitFor(() => expect(warned).toHaveBeenCalledOnce());

    expect(warned.mock.calls[0]![0]).toContain("Command timed out");
  });
});
