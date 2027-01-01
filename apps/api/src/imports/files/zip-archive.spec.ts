import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { ZipArchive } from "./zip-archive";

const MB = 1024 * 1024;

/** The archive with the first file's stated size changed in both its headers. */
function stating(size: number, bytes: Uint8Array): Uint8Array {
  const list = Buffer.from(bytes).indexOf("PK\u0001\u0002", 0, "latin1");
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  view.setUint32(22, size, true);
  view.setUint32(list + 24, size, true);
  return bytes;
}

/** The archive with every "b.md" in it renamed to "a.md". */
function withRepeatedName(bytes: Uint8Array): Uint8Array {
  return Buffer.from(
    Buffer.from(bytes).toString("latin1").replaceAll("b.md", "a.md"),
    "latin1",
  );
}

describe("ZipArchive", () => {
  it("lists the files with their folders and unpacks the one asked for", async () => {
    const archive = await ZipArchive.open(
      zipSync({
        "Vault/People/Mara.md": strToU8("A pilot."),
        "Vault/Places/": new Uint8Array(),
        "Vault\\Places\\Dock.md": strToU8("A harbor."),
      }),
      "vault.zip",
    );

    expect(archive.entries).toEqual([
      { path: "Vault/People/Mara.md", byteSize: 8 },
      { path: "Vault/Places/Dock.md", byteSize: 9 },
    ]);
    const file = await archive.read("Vault/Places/Dock.md", MB);
    expect(file?.toString()).toBe("A harbor.");
    expect(await archive.read("Other.md", MB)).toBeNull();
  });

  it.each(["../outside.md", "Notes/../../outside.md", "/etc/a.md", "C:\\a.md"])(
    "refuses an archive that holds the path %s",
    async (path) => {
      await expect(
        ZipArchive.open(zipSync({ [path]: strToU8("x") }), "vault.zip"),
      ).rejects.toThrow("unsafe path");
    },
  );

  it("refuses an archive that holds one path twice", async () => {
    const bytes = withRepeatedName(
      zipSync({ "a.md": strToU8("one"), "b.md": strToU8("two") }),
    );
    await expect(ZipArchive.open(bytes, "vault.zip")).rejects.toThrow(
      "two files with the same name in the same folder",
    );
  });

  it("doesn't unpack a file past the size it is given", async () => {
    const archive = await ZipArchive.open(
      zipSync({ "a.md": new Uint8Array(5 * MB) }),
      "vault.zip",
    );
    expect(await archive.read("a.md", 4 * MB)).toBeNull();
    expect(await archive.read("a.md", 5 * MB)).toHaveLength(5 * MB);
  });

  it("refuses a file that unpacks to more than the archive states", async () => {
    const bytes = stating(10, zipSync({ "a.md": new Uint8Array(5 * MB) }));
    const archive = await ZipArchive.open(bytes, "liar.zip");
    await expect(archive.read("a.md", MB)).rejects.toThrow(
      "a.md in it is damaged",
    );
  });

  it("stops once the files together unpack to too much", async () => {
    const zeros = new Uint8Array(60 * MB);
    const archive = await ZipArchive.open(
      zipSync({ "1": zeros, "2": zeros, "3": zeros, "4": zeros, "5": zeros }),
      "bomb.zip",
    );
    for (const path of ["1", "2", "3", "4"]) await archive.read(path, 60 * MB);
    await expect(archive.read("5", 60 * MB)).rejects.toThrow(
      "bomb.zip is too large when unzipped. Put fewer files in it",
    );
  });

  it("refuses an archive with too many files", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 20_001 }, (_, n) => [`${n}.md`, new Uint8Array()]),
    );
    await expect(
      ZipArchive.open(zipSync(files, { level: 0 }), "many.zip"),
    ).rejects.toThrow("more than 20,000 files");
  });

  it("says so when the file isn't an archive", async () => {
    await expect(
      ZipArchive.open(strToU8("hello"), "notes.zip"),
    ).rejects.toThrow("notes.zip can't be opened");
  });
});
