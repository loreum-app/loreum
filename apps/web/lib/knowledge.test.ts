import { describe, expect, it } from "vitest";
import {
  knowledgeAnswer,
  knowledgeToSave,
  recipientName,
  removeGrant,
  setGrant,
  withChange,
  type GrantDraft,
} from "@/lib/knowledge";
import type { KnowledgeGrant } from "@loreum/types";

const FEAST = {
  eventId: "feast",
  label: "The Feast",
  date: "Year 12",
  dateWritten: null,
};

function knownBy(name: string, from: KnowledgeGrant["from"] = null) {
  const id = name.toLowerCase();
  return {
    id: `grant-${id}`,
    audience: "CHARACTER",
    character: { id, name, slug: id },
    member: null,
    from,
    active: true,
    note: null,
  } satisfies KnowledgeGrant;
}

const TOM: KnowledgeGrant = {
  ...knownBy("Tom"),
  audience: "MEMBER",
  character: null,
  member: { id: "tom", name: "Tom" },
};
const ALL_PLAYERS: KnowledgeGrant = {
  ...TOM,
  audience: "ALL_PLAYERS",
  member: null,
};

describe("knowledgeAnswer", () => {
  it.each([
    ["Everyone", false, [knownBy("Kael")]],
    ["Secret", true, []],
    ["Known by Kael", true, [knownBy("Kael")]],
    ["Known by Kael and Orrin", true, [knownBy("Kael"), knownBy("Orrin")]],
    ["Known by Kael and 2 others", true, [TOM, knownBy("Kael"), knownBy("Mo")]],
    ["Known by all players", true, [knownBy("Kael"), ALL_PLAYERS]],
  ])("states %s", (answer, secret, grants) => {
    expect(knowledgeAnswer(secret, grants)).toBe(answer);
  });
});

describe("a changed grant", () => {
  const KAEL = knownBy("Kael", FEAST);
  const ORRIN = knownBy("Orrin");
  const saved = [KAEL, ORRIN];
  const names = (grants: readonly GrantDraft[]) => grants.map(recipientName);

  it("is no change once it is back to what was saved", () => {
    const noted = setGrant(saved, null, { ...ORRIN, note: "Overheard" });
    expect(noted).not.toBeNull();
    expect(setGrant(saved, noted, ORRIN)).toBeNull();
    expect(
      setGrant(saved, removeGrant(saved, null, KAEL), { ...KAEL }),
    ).toBeNull();
    const mira = setGrant(saved, null, knownBy("Mira"));
    expect(removeGrant(saved, mira, knownBy("Mira"))).toBeNull();
  });

  it("is sent with ids alone, and nothing about the untouched ones", () => {
    const change = removeGrant(
      saved,
      setGrant(saved, null, { ...KAEL, note: "Saw it" }),
      ORRIN,
    );
    expect(knowledgeToSave(change)).toEqual({
      knowledge: {
        set: [
          {
            audience: "CHARACTER",
            character: { id: "kael" },
            from: { eventId: "feast", date: "Year 12" },
            note: "Saw it",
          },
        ],
        remove: [{ audience: "CHARACTER", character: { id: "orrin" } }],
      },
    });
    expect(knowledgeToSave(null)).toEqual({});
  });

  it("applies over grants that someone else changed since", () => {
    const change = setGrant(saved, null, knownBy("Mira"));
    // Kael's grant was removed and Tom's added after the draft was kept.
    const now = [ORRIN, TOM];
    expect(names(withChange(now, change))).toEqual(["Orrin", "Tom", "Mira"]);
    expect(knowledgeToSave(change).knowledge?.set).toHaveLength(1);
  });
});
