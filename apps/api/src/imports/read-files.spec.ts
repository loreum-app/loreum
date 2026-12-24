import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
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
  options: { limitMs?: number } = {},
) {
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
  const pictures: number[] = [];
  try {
    const proposal = await readFiles(
      {
        files: Object.entries(files).map(([name, contents]) => ({
          name,
          bytes: typeof contents === "string" ? strToU8(contents) : contents,
        })),
        tables: {},
        maxRecords: 200,
      },
      (number, contents) => {
        pictures[number] = contents.byteLength;
        return Promise.resolve();
      },
      options,
    );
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
      "Import spreadsheets on their own",
    ],
    [
      "an archive of spreadsheets",
      { "a.zip": zip({ "a.csv": "Name\nMara" }) },
      "Unpack it and choose the spreadsheets themselves",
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

  it("refuses files that take too long to read", async () => {
    const { refused } = await reading(
      { "Mara.md": "A pilot." },
      { limitMs: 1 },
    );
    expect(refused).toBe(
      "These files are too large to read. Import them in parts.",
    );
  });
});
