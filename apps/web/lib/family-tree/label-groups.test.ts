import type { Relationship } from "@loreum/types";
import { describe, expect, it } from "vitest";
import { labelGroups } from "./label-groups";

let count = 0;
function between(
  label: string,
  targetLabel: string | null,
  changes: Partial<Relationship> = {},
): Relationship {
  count += 1;
  const person = (id: string) => ({
    id,
    name: id,
    slug: id,
    type: "CHARACTER" as const,
  });
  return {
    id: `rel-${count}`,
    projectId: "project-1",
    sourceEntityId: "ada",
    targetEntityId: "cleo",
    kind: "general",
    label,
    targetLabel,
    meaning: null,
    family: null,
    description: null,
    metadata: null,
    bidirectional: false,
    secret: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    start: null,
    end: null,
    period: { start: null, end: null },
    sourceAge: null,
    targetAge: null,
    sourceEntity: person("ada"),
    targetEntity: person("cleo"),
    ...changes,
  };
}

describe("labelGroups", () => {
  it("lists labels only an author can explain, with unclear family words first", () => {
    const groups = labelGroups([
      between("Father of", "Son of"),
      between("Sire of", "Scion of"),
      between("sire of ", "Scion of"),
      between("Father of", "Adopted son of"),
      between("Maker of", "Made by", { family: "other_parent" }),
      between("Mentor of", "Mentored by"),
      between("Member of", "Has member", { kind: "membership" }),
      between("Owns", "Owned by", {
        targetEntity: { id: "x", name: "X", slug: "x", type: "ORGANIZATION" },
      }),
    ]);
    expect(
      groups.map(({ label, family, unsettled, unclear, relationships }) => ({
        label,
        family,
        unsettled,
        unclear,
        count: relationships.length,
      })),
    ).toEqual([
      {
        label: "Father of",
        family: null,
        unsettled: true,
        unclear: true,
        count: 1,
      },
      {
        label: "Sire of",
        family: null,
        unsettled: true,
        unclear: false,
        count: 2,
      },
      {
        label: "Maker of",
        family: "other_parent",
        unsettled: false,
        unclear: false,
        count: 1,
      },
      {
        label: "Mentor of",
        family: null,
        unsettled: false,
        unclear: false,
        count: 1,
      },
    ]);
  });
});
