import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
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

/** The outcome, and the longest time that this thread couldn't do anything else. */
async function reading(
  files: Record<string, string | Uint8Array>,
  options: {
    workMs?: number;
    totalMs?: number;
    storeMs?: number;
    signal?: AbortSignal;
  } = {},
) {
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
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
        return new Promise((resolve) =>
          setTimeout(resolve, options.storeMs ?? 0),
        );
      },
      options,
    );
    const proposal = JSON.parse(
      Buffer.from(read.proposal).toString("utf8"),
    ) as Proposal;
    return { proposal, pictures, longest };
  } catch (error) {
    return { refused: (error as Error).message, pictures, longest };
  } finally {
    clearInterval(beat);
  }
}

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
    const { refused, longest } = await reading({
      "bomb.zip": zip(
        Object.fromEntries(
          Array.from({ length: 150 }, (_, n) => [`${n}.md`, note]),
        ),
      ),
    });
    expect(refused).toMatch(/too large/);
    expect(longest).toBeLessThan(500);
  }, 60_000);

  it("reads and plans as many records and characters as an import can have", async () => {
    // Letters that take two bytes in memory, with a link and HTML in each note.
    const words = "Тёмная вода у причала. ".repeat(80);
    const { proposal } = await reading({
      "vault.zip": zip(
        Object.fromEntries(
          Array.from({ length: 5_000 }, (_, n) => [
            `Characters/Sailor ${n}.md`,
            `---\ntags: [crew]\nship: Tern ${n}\n---\n<b>${words}</b> [[Sailor ${(n + 1) % 5_000}]]`,
          ]),
        ),
      ),
    });
    expect(proposal!.records).toHaveLength(5_000);

    const plan = new PlanThread();
    try {
      await plan.ask("open", {
        proposal: Buffer.from(JSON.stringify(proposal)),
        choices: {},
        world: EMPTY_WORLD,
        saved: {},
      });
      const { review } = await plan.ask("review", 1e9);
      expect(review.counts).toEqual([
        { kind: "CHARACTER", create: 5_000, update: 0 },
      ]);
      await plan.ask("saving");
    } finally {
      await plan.close();
    }
  }, 120_000);

  it("reads a small archive of megabytes of nested HTML in little time", async () => {
    const started = performance.now();
    const { proposal } = await reading({
      "bomb.zip": zip({ "a.md": "<b>".repeat(650_000), "b.md": "Open." }),
    });
    // Hidden, and then left out or cut like any text that is too long.
    expect(proposal!.records.map(({ text }) => text)).not.toContainEqual(
      expect.stringContaining("&lt;b&gt;"),
    );
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 60_000);

  it("ends when the import is cancelled", async () => {
    const cancelled = new AbortController();
    setTimeout(
      () => cancelled.abort(new Error("The import was cancelled")),
      3_000,
    );
    const { refused } = await reading(
      { "Mara.md": "![[a.png]]", "a.png": "1" },
      { storeMs: 20_000, signal: cancelled.signal },
    );
    expect(refused).toBe("The import was cancelled");
  }, 15_000);

  it("refuses files that take too long to read", async () => {
    const { refused } = await reading({ "Mara.md": "A pilot." }, { workMs: 1 });
    expect(refused).toBe(
      "These files are too large to read. Split them into smaller imports.",
    );
  });

  it("refuses files whose pictures take too long to store", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 50 }, (_, n) => [`${n}.png`, `picture ${n}`]),
    );
    const { refused, pictures } = await reading(
      {
        ...files,
        "Mara.md": Object.keys(files)
          .map((name) => `![[${name}]]`)
          .join(" "),
      },
      { storeMs: 1_000, totalMs: 6_000 },
    );
    expect(refused).toMatch(/too large to read/);
    expect(pictures.length).toBeLessThan(10);
  }, 30_000);

  it("reads long runs of spaces and brackets quickly", async () => {
    const spaces = " ".repeat(90_000);
    const started = performance.now();
    const { proposal } = await reading({
      "a.md": `A${spaces}b`,
      "b.md": `${"[[".repeat(20_000)}${"![".repeat(20_000)}`,
      "c.md": `# ${"#".repeat(20_000)}x${spaces.slice(40_000)}x`,
      "d.md": `${"<!--".repeat(10_000)}${"%%".repeat(10_001)}`,
      "e.md": `${"> ".repeat(40_000)}[!`,
    });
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
    expect(performance.now() - started).toBeLessThan(5_000);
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
