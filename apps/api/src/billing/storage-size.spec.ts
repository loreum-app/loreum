import { describe, expect, it } from "vitest";
import { parseStorageSize } from "./storage-size";

describe("parseStorageSize", () => {
  it.each([
    ["1048576", 1048576],
    ["500MB", 500 * 1024 ** 2],
    ["10 GB", 10 * 1024 ** 3],
    ["1.5gb", 1.5 * 1024 ** 3],
    ["0", 0],
  ])("reads %s as %d bytes", (text, bytes) => {
    expect(parseStorageSize(text)).toBe(bytes);
  });

  it.each(["", "ten GB", "5 parsecs", "-1GB", "1e3"])("refuses %j", (text) => {
    expect(parseStorageSize(text)).toBeNull();
  });
});
