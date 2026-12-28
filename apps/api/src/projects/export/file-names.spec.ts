import { describe, expect, it } from "vitest";
import { attachment, FileNames, safeFileName } from "./file-names";

describe("export file names", () => {
  it.each([
    ["../../etc/passwd", "etc-passwd"],
    ["C:\\Windows\\win.ini", "c-windows-win-ini"],
    ['=HYPERLINK("http://example.com")', "hyperlink-http-example-com"],
    ["+1+cmd|' /C calc'!A0", "1-cmd-c-calc-a0"],
    ["@SUM(A1)", "sum-a1"],
    ["photo\u202Egpj.exe", "photogpj-exe"],
    ["line\r\nbreak\0", "line-break"],
    ["CON", "con-file"],
    ["...", "untitled"],
    ["Фортуна", "фортуна"],
  ])("turns %j into a plain file name", (name, expected) => {
    expect(safeFileName(name)).toBe(expected);
  });

  it("shortens a long name without cutting a character in half", () => {
    expect(safeFileName("龍".repeat(200))).toBe("龍".repeat(40));
  });

  it("gives files that would share a path different ones, ignoring case", () => {
    const names = new FileNames();

    expect([
      names.path("lore", "The Reach", "md"),
      names.path("lore", "the reach!", "md"),
      names.path("notes", "The Reach", "md"),
    ]).toEqual([
      "lore/the-reach.md",
      "lore/the-reach-2.md",
      "notes/the-reach.md",
    ]);
  });

  it("writes a download header that a name can't break out of", () => {
    expect(attachment('Рич"; x=\r\nSet-Cookie: a', "markdown", "zip")).toBe(
      `attachment; filename="___-x-set-cookie-a-markdown.zip"; filename*=UTF-8''${encodeURIComponent("рич-x-set-cookie-a-markdown.zip")}`,
    );
  });
});
