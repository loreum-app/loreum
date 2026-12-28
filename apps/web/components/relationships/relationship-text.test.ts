import { describe, expect, it } from "vitest";
import type { RelationshipBound, RelationshipCore } from "@loreum/types";
import {
  compareByStart,
  relationshipFlags,
  relationshipSentence,
  sideRows,
  type SideRow,
} from "./relationship-text";

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
    needsEvent: false,
  };
}

const anakin = {
  id: "anakin",
  name: "Anakin Skywalker",
  slug: "anakin-skywalker",
  type: "CHARACTER",
};
const luke = {
  id: "luke",
  name: "Luke Skywalker",
  slug: "luke-skywalker",
  type: "CHARACTER",
};
const leia = {
  id: "leia",
  name: "Leia Organa",
  slug: "leia-organa",
  type: "CHARACTER",
};
const alliance = {
  id: "alliance",
  name: "Rebel Alliance",
  slug: "rebel-alliance",
  type: "ORGANIZATION",
};

function relationship(
  fields: Partial<RelationshipCore> & Pick<RelationshipCore, "id" | "label">,
): RelationshipCore {
  return {
    secret: false,
    kind: "general",
    meaning: null,
    targetLabel: null,
    bidirectional: false,
    family: null,
    description: null,
    start: null,
    end: null,
    period: { start: null, end: null },
    sourceAge: null,
    targetAge: null,
    ...fields,
  };
}

type RowFields = Omit<SideRow, "oneWay" | "label" | "sourceLabel">;

/** A row with this entity's own label. */
function row(fields: Partial<RowFields> & { label: string }): SideRow {
  return {
    id: "r1",
    side: "source",
    kind: "general",
    other: luke,
    entityName: "Anakin Skywalker",
    description: null,
    start: null,
    end: null,
    period: { start: null, end: null },
    age: null,
    ...fields,
    oneWay: false,
  };
}

describe("relationshipSentence", () => {
  it("reads a two-way relationship from this side with its start and this entity's age", () => {
    expect(
      relationshipSentence(
        row({
          label: "Father of",
          other: luke,
          start: dateBound("19 BBY", -19),
          period: { start: -19, end: null },
          age: { kind: "character", years: 22, ended: false, endDate: null },
        }),
      ),
    ).toBe("Father of Luke Skywalker, from 19 BBY, age 22");
  });

  it("reads a relationship this entity has no label on from source to target", () => {
    expect(
      relationshipSentence({
        ...row({
          side: "target",
          label: "",
          other: anakin,
          entityName: "Luke Skywalker",
          start: dateBound("19 BBY", -19),
          period: { start: -19, end: null },
        }),
        oneWay: true,
        label: null,
        sourceLabel: "Father of",
      }),
    ).toBe("Anakin Skywalker → Father of → Luke Skywalker, from 19 BBY");
  });

  it("gives a membership's end and the member's age on the member's page", () => {
    expect(
      relationshipSentence(
        row({
          kind: "membership",
          label: "Member of",
          other: alliance,
          start: dateBound("0 BBY", 0),
          end: dateBound("4 ABY", 4),
          period: { start: 0, end: 4 },
          age: { kind: "character", years: 19, ended: false, endDate: null },
        }),
      ),
    ).toBe("Member of Rebel Alliance, from 0 BBY to 4 ABY, age 19");
  });

  it("gives the organization's own age on the organization's page", () => {
    expect(
      relationshipSentence(
        row({
          side: "target",
          kind: "membership",
          label: "Has member",
          other: leia,
          start: dateBound("0 BBY", 0),
          end: dateBound("4 ABY", 4),
          period: { start: 0, end: 4 },
          age: {
            kind: "organization",
            years: 2,
            ended: false,
            endDate: null,
          },
        }),
      ),
    ).toBe(
      "Has member Leia Organa, from 0 BBY to 4 ABY, founded 2 years earlier",
    );
  });

  it("leaves out the period and the age when asked for the label and name only", () => {
    expect(
      relationshipSentence(
        row({
          label: "Father of",
          other: luke,
          start: dateBound("19 BBY", -19),
          period: { start: -19, end: null },
          age: { kind: "character", years: 22, ended: false, endDate: null },
        }),
        { period: false, age: false },
      ),
    ).toBe("Father of Luke Skywalker");
  });
});

describe("sideRows", () => {
  it("reads each relationship from the entity's side, with that side's age", () => {
    const fatherhood = relationship({
      id: "fatherhood",
      label: "Father of",
      targetLabel: "Son of",
      start: dateBound("19 BBY", -19),
      period: { start: -19, end: null },
      sourceAge: { kind: "character", years: 22, ended: false, endDate: null },
      targetAge: { kind: "character", years: 0, ended: false, endDate: null },
    });
    const siblings = relationship({
      id: "siblings",
      label: "Brother of",
      targetLabel: "Sister of",
      description: "Twins",
    });
    const guardian = relationship({ id: "guardian", label: "Guardian of" });

    const rows = sideRows({
      name: "Anakin Skywalker",
      sourceRelationships: [{ ...fatherhood, targetEntity: luke }],
      targetRelationships: [
        { ...siblings, sourceEntity: luke },
        { ...guardian, sourceEntity: leia },
      ],
    });

    expect(rows).toEqual([
      {
        id: "fatherhood",
        side: "source",
        kind: "general",
        label: "Father of",
        oneWay: false,
        other: luke,
        entityName: "Anakin Skywalker",
        description: null,
        start: dateBound("19 BBY", -19),
        end: null,
        period: { start: -19, end: null },
        age: { kind: "character", years: 22, ended: false, endDate: null },
      },
      {
        id: "siblings",
        side: "target",
        kind: "general",
        label: "Sister of",
        oneWay: false,
        other: luke,
        entityName: "Anakin Skywalker",
        description: "Twins",
        start: null,
        end: null,
        period: { start: null, end: null },
        age: null,
      },
      {
        id: "guardian",
        side: "target",
        kind: "general",
        oneWay: true,
        label: null,
        sourceLabel: "Guardian of",
        other: leia,
        entityName: "Anakin Skywalker",
        description: null,
        start: null,
        end: null,
        period: { start: null, end: null },
        age: null,
      },
    ]);
  });

  it("lists a relationship of an entity with itself once, from the source side", () => {
    const reflection = relationship({ id: "self", label: "Rival of" });

    expect(
      sideRows({
        name: "Anakin Skywalker",
        sourceRelationships: [{ ...reflection, targetEntity: anakin }],
        targetRelationships: [{ ...reflection, sourceEntity: anakin }],
      }),
    ).toEqual([
      {
        id: "self",
        side: "source",
        kind: "general",
        label: "Rival of",
        oneWay: false,
        other: anakin,
        entityName: "Anakin Skywalker",
        description: null,
        start: null,
        end: null,
        period: { start: null, end: null },
        age: null,
      },
    ]);
  });

  it("reads a relationship saved with only the source's label normally from the source and from source to target on the target's side", () => {
    const guardian = relationship({ id: "guardian", label: "Guardian of" });

    const fromSource = sideRows({
      name: "Anakin Skywalker",
      sourceRelationships: [{ ...guardian, targetEntity: luke }],
      targetRelationships: [],
    });
    const fromTarget = sideRows({
      name: "Luke Skywalker",
      sourceRelationships: [],
      targetRelationships: [{ ...guardian, sourceEntity: anakin }],
    });

    expect([
      fromSource.map((r) => [r.oneWay, relationshipSentence(r)]),
      fromTarget.map((r) => [r.oneWay, relationshipSentence(r)]),
    ]).toEqual([
      [[false, "Guardian of Luke Skywalker"]],
      [[true, "Anakin Skywalker → Guardian of → Luke Skywalker"]],
    ]);
  });
});

describe("relationshipFlags", () => {
  it("asks for the other side's label when a relationship has none", () => {
    expect(
      relationshipFlags(
        relationship({ id: "r1", label: "Father of" }),
        new Set(),
      ),
    ).toEqual(["Add the other side's label"]);
  });

  it("asks to edit a membership role that doesn't read as a phrase", () => {
    expect(
      relationshipFlags(
        relationship({
          id: "r1",
          kind: "membership",
          label: "Leader",
          targetLabel: "Has member",
        }),
        new Set(),
      ),
    ).toEqual(['Edit the role into a phrase, such as "Leader of"']);
  });

  it("marks a membership that overlaps another of the same pair", () => {
    expect(
      relationshipFlags(
        relationship({
          id: "r1",
          kind: "membership",
          label: "Member of",
          targetLabel: "Has member",
        }),
        new Set(["r1"]),
      ),
    ).toEqual(["Overlaps another membership of the same pair"]);
  });

  it("raises nothing for a two-way relationship with a phrase label", () => {
    expect(
      relationshipFlags(
        relationship({
          id: "r1",
          kind: "membership",
          label: "Leader of",
          targetLabel: "Has member",
        }),
        new Set(["r2"]),
      ),
    ).toEqual([]);
  });
});

describe("compareByStart", () => {
  it("puts open starts first, then placed starts in order, then starts without a position, each tie by name", () => {
    const unplaced = row({
      id: "unplaced",
      label: "Friend of",
      other: anakin,
      start: { ...dateBound("Long ago", 0), dateValue: null },
      period: { start: null, end: 4 },
    });
    const late = row({
      id: "late",
      label: "Member of",
      other: alliance,
      start: dateBound("0 BBY", 0),
      period: { start: 0, end: null },
    });
    const early = row({
      id: "early",
      label: "Brother of",
      other: leia,
      start: dateBound("19 BBY", -19),
      period: { start: -19, end: null },
    });
    const open = row({
      id: "open",
      label: "Rival of",
      other: luke,
      end: dateBound("4 ABY", 4),
      period: { start: null, end: 4 },
    });
    const openToo = row({
      id: "open-too",
      label: "Friend of",
      other: anakin,
      end: dateBound("4 ABY", 4),
      period: { start: null, end: 4 },
    });

    expect(
      [unplaced, late, early, open, openToo]
        .sort(compareByStart)
        .map((sorted) => sorted.id),
    ).toEqual(["open-too", "open", "early", "late", "unplaced"]);
  });
});
