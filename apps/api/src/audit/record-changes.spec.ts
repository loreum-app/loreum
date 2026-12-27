import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../config/app.config";
import type { SharedRedis } from "../redis/shared-redis";
import { RecordChanges } from "./record-changes";

function redisWith(publish: () => Promise<number>, ready = true) {
  const spy = vi.fn(publish);
  return {
    spy,
    changes: new RecordChanges(
      { ready, publish: spy } as never as SharedRedis,
      { queuePrefix: "test" } as AppConfig,
    ),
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
        "test:records-changed",
        {
          projectId: "p1",
          records: [
            { model: "Entity", id: "kael" },
            { model: "LoreArticle", id: "tides" },
          ],
        },
      ],
      [
        "test:records-changed",
        { projectId: "p2", records: [{ model: "Scene", id: "one" }] },
      ],
    ]);
  });

  it("says when only a text was saved by itself, and not when other records changed with it", () => {
    const { changes, spy } = redisWith(async () => 1);
    const autosaved = new Set(["p1"]);

    changes.announce([entry("p1", "Scene", "one")], autosaved);
    changes.announce(
      [entry("p1", "Scene", "one"), entry("p1", "Entity", "kael")],
      autosaved,
    );

    expect(
      spy.mock.calls.map((call) =>
        JSON.parse((call as unknown[])[1] as string),
      ),
    ).toEqual([
      {
        projectId: "p1",
        records: [{ model: "Scene", id: "one" }],
        textsOnly: true,
      },
      {
        projectId: "p1",
        records: [
          { model: "Scene", id: "one" },
          { model: "Entity", id: "kael" },
        ],
      },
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
