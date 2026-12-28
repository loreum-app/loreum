import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabNotice } from "@loreum/types";
import { CollabLimits } from "./collab-limits";
import type { CollabRooms } from "./collab-rooms";
import { PageUpdates } from "./page-updates";
import type { PageViews } from "./page-views";
import type { Page } from "./room";

const READ_MS = 200;

/** When players' pages are read, with a clock and reads the test controls. */
describe("Reading players' pages after changes", () => {
  let updates: PageUpdates;
  /** The pages read so far, as "world page". */
  let reads: string[];
  let told: { name: string; notice: CollabNotice }[];

  beforeEach(() => {
    vi.useFakeTimers();
    reads = [];
    told = [];
    updates = new PageUpdates(
      {
        isOpen: () => true,
        tell: (name: string, notice: CollabNotice) =>
          told.push({ name, notice }),
      } as unknown as CollabRooms,
      {
        digest: async (world: string, _reader: string, page: Page) => {
          reads.push(`${world} ${page.id ?? page.kind}`);
          await new Promise((resolve) => setTimeout(resolve, READ_MS));
          return "the same";
        },
      } as unknown as PageViews,
      Object.assign(new CollabLimits(), { pageUpdateMs: 20 }),
    );
  });

  afterEach(() => {
    updates.onModuleDestroy();
    vi.useRealTimers();
  });

  const playerOpens = (world: string, page: Page) =>
    updates.joined(
      `${world}/${page.id ?? page.kind}`,
      { projectId: world, readerId: "mira", page },
      true,
    );
  const entity = (id: string): Page => ({ kind: "Entity", id });

  it("reads a page once more after any number of changes during a read", async () => {
    playerOpens("reach", entity("kael"));
    await vi.advanceTimersByTimeAsync(1_000);
    reads = [];

    updates.worldChanged("reach");
    for (let change = 0; change < 5; change += 1) {
      await vi.advanceTimersByTimeAsync(25);
      updates.worldChanged("reach");
    }
    await vi.advanceTimersByTimeAsync(10_000);

    expect(reads).toEqual(["reach kael", "reach kael"]);
  });

  it("lets worlds take turns, however many pages one has open", async () => {
    for (const id of ["a", "b", "c", "e"]) playerOpens("busy", entity(id));
    playerOpens("quiet", entity("d"));

    await vi.advanceTimersByTimeAsync(1_000);

    // "a" was being read already, and "b" waited before "d" did.
    expect(reads).toEqual(["busy a", "busy b", "quiet d", "busy c", "busy e"]);
  });

  it("reads a page for a text that was saved only when the page shows it", async () => {
    playerOpens("reach", entity("kael"));
    playerOpens("reach", { kind: "LoreArticle", id: "tides" });
    playerOpens("reach", { kind: "Timeline", id: null });
    playerOpens("reach", { kind: "Relationships", id: null });
    await vi.advanceTimersByTimeAsync(2_000);
    reads = [];

    updates.worldChanged("reach", [{ model: "Entity", id: "kael" }]);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(reads).toEqual(["reach kael"]);
  });

  it("reads the storyboard's pages for the texts they show", async () => {
    playerOpens("reach", { kind: "Storyboard", id: null });
    playerOpens("reach", { kind: "Work", id: "tides" });
    playerOpens("reach", { kind: "Plotline", id: "crossing" });
    await vi.advanceTimersByTimeAsync(2_000);
    const readFor = async (model: string, id: string) => {
      reads = [];
      updates.worldChanged("reach", [{ model, id }]);
      await vi.advanceTimersByTimeAsync(2_000);
      return reads;
    };

    expect({
      scene: await readFor("Scene", "sail"),
      work: await readFor("Work", "tides"),
      otherWork: await readFor("Work", "logbook"),
      plotline: await readFor("Plotline", "crossing"),
      entity: await readFor("Entity", "kael"),
    }).toEqual({
      scene: ["reach tides"],
      work: ["reach Storyboard", "reach tides"],
      otherWork: ["reach Storyboard"],
      plotline: ["reach Storyboard", "reach crossing"],
      entity: [],
    });
  });

  it("tells an author's page whose texts were saved, unless something else changed too", async () => {
    const room = { projectId: "reach", readerId: "ravi", page: null };
    updates.joined("reach/ravi", room, false);
    const text = (id: string) =>
      updates.worldChanged("reach", [{ model: "Scene", id }]);

    text("one");
    text("two");
    await vi.advanceTimersByTimeAsync(100);
    text("one");
    updates.worldChanged("reach");
    await vi.advanceTimersByTimeAsync(100);

    expect(told.map(({ notice }) => notice)).toEqual([
      { type: "changed" },
      { type: "changed", texts: ["one", "two"] },
      { type: "changed" },
    ]);
  });
});
