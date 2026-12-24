import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  distinctNames,
  factId,
  FIXED_TABLES,
  namesByAge,
  type GameColumn,
} from "./game-data-tables";

describe("fact ids", () => {
  it.each([
    ["Met the ferryman", "met_the_ferryman"],
    ["  MET the Ferryman ", "met_the_ferryman"],
    ["Chapter 2 done", "chapter_2_done"],
  ])("reads %j as %s", (phrase, expected) => {
    expect(factId(phrase)).toBe(expected);
  });

  it("tells apart phrases that differ only in marks", () => {
    const ids = [
      "met mira",
      "met mira?",
      "met-mira",
      "met  mira",
      "встретил миру",
      "встретила миру",
      "a".repeat(80),
      "a".repeat(81),
    ].map(factId);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !/^[a-z0-9_]+$/.test(id))).toEqual([]);
  });

  it("never gives the name an engine reads as no name", () => {
    expect(factId("None")).toMatch(/^none_[0-9a-f]{8}$/);
  });
});

describe("column names", () => {
  const names = (keys: string[], reserved: string[] = []) => {
    const given = distinctNames(keys, {
      keyOf: (key) => key,
      fallback: "Field",
      reserved,
    });
    return keys.map((key) => given.get(key)!.name);
  };

  it("makes names every engine's language accepts", () => {
    expect(names(["hit_points", "class", "3rd_eye", "name"], ["Name"])).toEqual(
      ["HitPoints", "Class", "Field3rdEye", "NameField"],
    );
  });

  it("tells apart keys that would share a name, whatever their order", () => {
    const [first, second] = names(["hit_points", "hitpoints"]);

    expect(first).toMatch(/^HitPoints_[0-9a-f]{8}$/);
    expect(second).toMatch(/^Hitpoints_[0-9a-f]{8}$/);
    expect(names(["hitpoints", "hit_points"])).toEqual([second, first]);
  });
});

describe("names by age", () => {
  const names = (keys: string[]) => [
    ...namesByAge(keys, {
      keyOf: (key) => key,
      fallback: "Type",
      reserved: ["Characters"],
    }).values(),
  ];

  it("keeps an older name when a later one would be the same", () => {
    expect(names(["foo-bar"])).toEqual([{ name: "FooBar", clashes: false }]);
    expect(names(["foo-bar", "foobar"])).toEqual([
      { name: "FooBar", clashes: false },
      {
        name: expect.stringMatching(/^Foobar_[0-9a-f]{8}$/),
        clashes: true,
      },
    ]);
  });

  it("keeps clear of reserved names", () => {
    expect(names(["characters", "characters-type"])).toEqual([
      { name: "CharactersType", clashes: false },
      {
        name: expect.stringMatching(/^CharactersType_[0-9a-f]{8}$/),
        clashes: true,
      },
    ]);
  });
});

describe("the Unreal Engine row structs in docs/GAME_DATA_EXPORT.md", () => {
  const guide = readFileSync(
    path.resolve(__dirname, "../../../../../docs/GAME_DATA_EXPORT.md"),
    "utf8",
  );

  function structFields(table: string): Record<string, string> {
    const body = new RegExp(
      `struct FLoreum${table}Row : public FTableRowBase\\s*\\{([\\s\\S]*?)\\n\\};`,
    ).exec(guide)?.[1];
    if (!body) throw new Error(`No struct for ${table}`);
    return Object.fromEntries(
      [
        ...body.matchAll(
          /UPROPERTY\([^)]*\)\s+(\S+)\s+(\w+)(?:\s*=\s*[^;]+)?;/g,
        ),
      ].map(([, type, name]) => [name!, type!]),
    );
  }

  const TYPES: Record<GameColumn["type"], string[]> = {
    text: ["FString", "FText", "FName"],
    texts: ["TArray<FString>"],
    id: ["FName"],
    ids: ["TArray<FName>"],
    number: ["double"],
    integer: ["int32"],
    boolean: ["bool"],
    choice: ["FName"],
  };

  it.each(FIXED_TABLES.map((table) => [table.name, table] as const))(
    "has every column of %s with a type that holds it",
    (name, table) => {
      const fields = structFields(name);
      // The row name is the table's key, so a struct has no field for it.
      const columns = table.columns.filter((column) => column.name !== "Name");

      expect(Object.keys(fields)).toEqual(columns.map(({ name }) => name));
      expect(
        columns.filter(
          (column) => !TYPES[column.type].includes(fields[column.name]!),
        ),
      ).toEqual([]);
    },
  );
});
