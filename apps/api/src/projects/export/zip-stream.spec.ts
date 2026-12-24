import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ZipStream } from "./zip-stream";

function collected(maxFileBytes?: number) {
  const chunks: Uint8Array[] = [];
  const zip = new ZipStream(
    {
      write: (chunk) => {
        chunks.push(chunk);
        return Promise.resolve();
      },
    },
    new Date("2026-05-01T12:00:00Z"),
    maxFileBytes,
  );
  return { zip, bytes: () => Buffer.concat(chunks) };
}

describe("ZipStream", () => {
  it("writes an archive that reads back as the files given, with names in any script", async () => {
    const { zip, bytes } = collected();
    await zip.file("a.txt", "first");
    const long = zip.open("lore/фортуна.md");
    await long.write("one ");
    await long.write("two ✓");
    await long.close();
    await zip.end();

    const files = Object.fromEntries(
      Object.entries(unzipSync(bytes())).map(([path, data]) => [
        path,
        strFromU8(data),
      ]),
    );
    expect(files).toEqual({ "a.txt": "first", "lore/фортуна.md": "one two ✓" });
  });

  it("sends a large file on while it is written", async () => {
    const { zip, bytes } = collected();
    const file = zip.open("large.txt");
    for (let part = 0; part < 40; part += 1) {
      await file.write(
        Array.from({ length: 5000 }, (_, i) =>
          (part * i * 7919).toString(36),
        ).join(),
      );
    }

    expect(bytes().length).toBeGreaterThan(100_000);
  });

  it("refuses a file larger than its limit before compression, however small it is after", async () => {
    const { zip } = collected(1000);
    await zip.file("a.txt", "a".repeat(1000));
    const large = zip.open("large.txt");
    await large.write("a".repeat(600));

    await expect(large.write("a".repeat(401))).rejects.toThrow(
      "A file in an export archive is too large",
    );
  });

  it("refuses two files with one path", async () => {
    const { zip } = collected();
    await zip.file("a.txt", "first");

    expect(() => zip.open("a.txt")).toThrow("two files with one path");
  });
});
