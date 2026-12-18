import { readdirSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

/**
 * Prisma applies migrations in the order of their folder names. Two
 * branches that each pick the same timestamp merge into a pair whose order
 * depends on the rest of the name, so each timestamp belongs to one
 * migration.
 */

/**
 * Timestamps that shipped migrations already share. Renaming a shipped
 * migration would make Prisma apply it again, so these stay as they are.
 */
const SHIPPED_SHARED_TIMESTAMPS = new Set(["20261202000000"]);

describe("migration folders", () => {
  it("each have a timestamp no other migration uses", () => {
    const folders = readdirSync(
      path.resolve(__dirname, "../../prisma/migrations"),
      { withFileTypes: true },
    )
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const byTimestamp = new Map<string, string[]>();
    for (const folder of folders) {
      const timestamp = folder.split("_")[0]!;
      byTimestamp.set(timestamp, [
        ...(byTimestamp.get(timestamp) ?? []),
        folder,
      ]);
    }

    expect(
      [...byTimestamp].filter(
        ([timestamp, names]) =>
          names.length > 1 && !SHIPPED_SHARED_TIMESTAMPS.has(timestamp),
      ),
    ).toEqual([]);
  });
});
