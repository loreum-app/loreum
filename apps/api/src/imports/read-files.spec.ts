import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workTime } from "../test/work-time";
import type { Proposal } from "./proposal";
import { PlanThread } from "./import-planner";
import { EMPTY_WORLD } from "./plan/world-snapshot";
import { readFiles } from "./read-files";

const zip = (files: Record<string, string | Uint8Array>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([path, contents]) => [
        path,
        typeof contents === "string" ? strToU8(contents) : contents,
      ]),
    ),
  );

/**
 * The outcome of reading the files. `keep` stands for storing a picture. A
 * read runs until it ends by itself, or until a test moves the clock.
 */
async function reading(
  files: Record<string, string | Uint8Array>,
  {
    keep = async () => {},
    signal,
  }: { keep?: () => Promise<void>; signal?: AbortSignal } = {},
) {
  const pictures: number[] = [];
  try {
    const read = await readFiles(
      {
        files: Object.entries(files).map(([name, contents]) => ({
          name,
          bytes: typeof contents === "string" ? strToU8(contents) : contents,
        })),
        tables: {},
        maxRecords: 5_000,
        typeNames: [],
      },
      (number, contents) => {
        pictures[number] = contents.byteLength;
        return keep();
      },
      { signal },
    );
    const proposal = JSON.parse(
      Buffer.from(read.proposal).toString("utf8"),
    ) as Proposal;
    return { proposal, pictures };
  } catch (error) {
    return { refused: (error as Error).message, pictures };
  }
}

/** What `work` comes to, and the processor time that it took. */
async function measured<T>(work: Promise<T>): Promise<[T, number]> {
  const before = workTime();
  return [await work, workTime() - before];
}

const MINUTE = 60_000;

// The time limits of reading and planning pass only when a test says so. The
// threads that do the work have clocks of their own.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("readFiles", () => {
  it.each([
    ["SPREADSHEET", { "people.csv": "Name\nMara" }],
    ["MARKDOWN", { "Mara.md": "A pilot." }],
    ["MARKDOWN", { "vault.zip": zip({ "Mara.md": "A", "a.json": "{}" }) }],
    [
      "WORLD_ANVIL",
      {
        "world.zip": zip({
          "a/mara.json": JSON.stringify({
            title: "Mara",
            entityClass: "Person",
            state: "public",
          }),
        }),
      },
    ],
  ])("recognizes files as %s", async (source, files) => {
    const { proposal } = await reading(files as Record<string, string>);
    expect(proposal).toMatchObject({ source, records: [{ name: "Mara" }] });
  });

  it("hands over the pictures one after another", async () => {
    const { pictures } = await reading({
      "Mara.md": "![[a.png]] ![[b.png]]",
      "a.png": "12",
      "b.png": "123",
    });
    expect(pictures).toEqual([2, 3]);
  });

  it.each([
    [
      "a spreadsheet together with notes",
      { "a.csv": "Name\nMara", "b.md": "x" },
      "You can't import spreadsheets together with other files",
    ],
    [
      "an archive of spreadsheets",
      { "a.zip": zip({ "a.csv": "Name\nMara" }) },
      "Unzip it and upload the spreadsheets themselves",
    ],
    [
      "an archive of something else",
      { "a.zip": zip({ "a.pdf": "x" }) },
      "found no Markdown notes",
    ],
  ])("refuses %s", async (_what, files, message) => {
    const { refused } = await reading(files as Record<string, string>);
    expect(refused).toContain(message);
  });

  it("refuses an archive that unpacks to too much, while other work goes on", async () => {
    const note = new Uint8Array(1_900_000).fill(120);
    const files = {
      "bomb.zip": zip(
        Object.fromEntries(
          Array.from({ length: 150 }, (_, n) => [`${n}.md`, note]),
        ),
      ),
    };
    const before = process.threadCpuUsage();
    const { refused } = await reading(files);
    const { user, system } = process.threadCpuUsage(before);
    expect(refused).toMatch(/too large/);
    // What this thread did itself, in which it could do nothing else.
    expect((user + system) / 1_000).toBeLessThan(500);
  }, 60_000);

  it("reads and plans as many records and characters as an import can have", async () => {
    // Letters that take two bytes in memory, with a link and HTML in each note.
    const words = "Тёмная вода у причала. ".repeat(80);
    const [{ proposal }, readTime] = await measured(
      reading({
        "vault.zip": zip(
          Object.fromEntries(
            Array.from({ length: 5_000 }, (_, n) => [
              `Characters/Sailor ${n}.md`,
              `---\ntags: [crew]\nship: Tern ${n}\n---\n<b>${words}</b> [[Sailor ${(n + 1) % 5_000}]]`,
            ]),
          ),
        ),
      }),
    );
    expect(proposal!.records).toHaveLength(5_000);
    expect(readTime).toBeLessThan(MINUTE);

    const plan = new PlanThread();
    try {
      const [, openTime] = await measured(
        plan.ask("open", {
          proposal: Buffer.from(JSON.stringify(proposal)),
          choices: {},
          world: EMPTY_WORLD,
          saved: {},
        }),
      );
      const [{ review }, reviewTime] = await measured(plan.ask("review", 1e9));
      expect(review.counts).toEqual([
        { kind: "CHARACTER", create: 5_000, update: 0 },
      ]);
      const [, savingTime] = await measured(plan.ask("saving"));
      // Each answer has 20 seconds.
      expect(Math.max(openTime, reviewTime, savingTime)).toBeLessThan(20_000);
    } finally {
      await plan.close();
    }
  }, 120_000);

  it("reads a small archive of megabytes of nested HTML in little time", async () => {
    const [{ proposal }, time] = await measured(
      reading({
        "bomb.zip": zip({ "a.md": "<b>".repeat(650_000), "b.md": "Open." }),
      }),
    );
    // Hidden, and then left out or cut like any text that is too long.
    expect(proposal!.records.map(({ text }) => text)).not.toContainEqual(
      expect.stringContaining("&lt;b&gt;"),
    );
    expect(time).toBeLessThan(15_000);
  }, 60_000);

  it("ends when the import is cancelled while a picture is stored", async () => {
    const cancelled = new AbortController();
    const { refused, pictures } = await reading(
      { "Mara.md": "![[a.png]]", "a.png": "1" },
      {
        keep: () => {
          cancelled.abort(new Error("The import was cancelled"));
          return new Promise(() => {});
        },
        signal: cancelled.signal,
      },
    );
    expect(refused).toBe("The import was cancelled");
    expect(pictures).toEqual([1]);
  });

  it("refuses files that take longer than a minute to read", async () => {
    // The thread has only started.
    const inTime = reading({ "Mara.md": "A pilot." });
    vi.advanceTimersByTime(MINUTE - 1);
    expect(await inTime).toMatchObject({
      proposal: { records: [{ name: "Mara" }] },
    });

    const tooLate = reading({ "Mara.md": "A pilot." });
    vi.advanceTimersByTime(MINUTE);
    expect((await tooLate).refused).toBe(
      "These files are too large to read. Split them into smaller imports.",
    );
  });

  it("refuses files whose pictures take longer than ten minutes to store, and counts that time apart", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 50 }, (_, n) => [`${n}.png`, `picture ${n}`]),
    );
    let stored = 0;
    const { refused, pictures } = await reading(
      {
        ...files,
        "Mara.md": Object.keys(files)
          .map((name) => `![[${name}]]`)
          .join(" "),
      },
      {
        // Each takes longer than all of the reading may.
        keep: () => {
          vi.advanceTimersByTime(1.5 * MINUTE);
          stored += 1;
          return stored < 7 ? Promise.resolve() : new Promise(() => {});
        },
      },
    );
    expect(refused).toBe(
      "These files are too large to read. Split them into smaller imports.",
    );
    // The seventh would be done after ten and a half minutes.
    expect(pictures).toHaveLength(7);
  });

  it("reads long runs of spaces and brackets quickly", async () => {
    const spaces = " ".repeat(90_000);
    const [{ proposal }, time] = await measured(
      reading({
        "a.md": `A${spaces}b`,
        "b.md": `${"[[".repeat(20_000)}${"![".repeat(20_000)}`,
        "c.md": `# ${"#".repeat(20_000)}x${spaces.slice(40_000)}x`,
        "d.md": `${"<!--".repeat(10_000)}${"%%".repeat(10_001)}`,
        "e.md": `${"> ".repeat(40_000)}[!`,
      }),
    );
    expect(proposal).toMatchObject({
      warnings: [],
      records: [
        { name: "a" },
        { name: "b" },
        { name: "c" },
        { name: "d" },
        { name: "e" },
      ],
    });
    // Starting the thread takes part of it.
    expect(time).toBeLessThan(5_000);
  }, 60_000);

  it("refuses files that become much more text than they hold", async () => {
    const columns = Array.from({ length: 100 }, (_, n) => `F${n}`);
    const { refused } = await reading({
      "people.csv": [
        ["Name", ...columns].join(","),
        ...Array.from({ length: 199 }, (_, n) =>
          [`P${n}`, ...columns.map(() => "x".repeat(1_000))].join(","),
        ),
      ].join("\n"),
    });
    expect(refused).toMatch(/too large|too much/);
  }, 60_000);
});
