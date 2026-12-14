import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ageAtPosition,
  ageKind,
  ageBetween,
  ageText,
  findMembershipOverlaps,
  holdsAt,
  LIFE_END_LABELS,
  LIFE_START_LABELS,
  lifeLabelKind,
  periodsOverlap,
  type AgeValue,
} from "./entity-life";

describe("life labels", () => {
  it("lists the start and end labels in spec order", () => {
    assert.deepEqual(LIFE_START_LABELS, [
      "Alive",
      "Born",
      "Created",
      "Built",
      "Founded",
      "Formed",
      "Established",
    ]);
    assert.deepEqual(LIFE_END_LABELS, [
      "Deceased",
      "Dead",
      "Died",
      "Destroyed",
      "Dissolved",
      "Disbanded",
    ]);
  });
  it("classifies a status ignoring case and spacing", () => {
    assert.deepEqual(
      [" born ", "FOUNDED", "dissolved", "Wounded", ""].map(lifeLabelKind),
      ["start", "start", "end", null, null],
    );
  });
  it("matches as references are matched: only ASCII whitespace is trimmed and internal runs collapse", () => {
    assert.deepEqual(
      [" born", "born ", "Dis  banded", "\tDied\n"].map(lifeLabelKind),
      [null, null, null, "end"],
    );
  });
});

describe("holdsAt", () => {
  it("includes both ends of a closed period", () => {
    const period = { start: 2, end: 5 };
    assert.deepEqual(
      [1.9, 2, 5, 5.1].map((at) => holdsAt(period, at)),
      [false, true, true, false],
    );
  });
  it("treats a missing end as open on that side", () => {
    assert.deepEqual(
      [
        holdsAt({ start: null, end: 5 }, -100),
        holdsAt({ start: 2, end: null }, 1000),
        holdsAt({ start: null, end: null }, 0),
      ],
      [true, true, true],
    );
  });
});

describe("ageBetween", () => {
  it("does not count a birthday later in the year in standard calendars", () => {
    // 15 June of year 1, and 14 and 15 June of year 23, as era years.
    const born = 1 + 165 / 365,
      dayBefore = 23 + 164 / 365,
      birthday = 23 + 165 / 365;
    assert.deepEqual(
      [
        ageBetween(born, dayBefore, "standard"),
        ageBetween(born, birthday, "standard"),
      ],
      [21, 22],
    );
  });
  it("floors custom-calendar differences without floating-point noise", () => {
    assert.deepEqual(
      [ageBetween(0.6, 4.6, "custom"), ageBetween(-19, 22.999, "custom")],
      [4, 41],
    );
  });
});

describe("ageAtPosition", () => {
  const life = { start: 0, end: 45, endDate: "4 ABY" };
  it("shows nothing before the start, without a start, or for a kind with no age", () => {
    assert.deepEqual(
      [
        ageAtPosition(life, "character", -1, "custom"),
        ageAtPosition(
          { start: null, end: null, endDate: null },
          "character",
          5,
          "custom",
        ),
        ageAtPosition(life, null, 5, "custom"),
      ],
      [null, null, null],
    );
  });
  it("counts years from the start while the entity exists", () => {
    assert.deepEqual(ageAtPosition(life, "character", 22, "custom"), {
      kind: "character",
      years: 22,
      ended: false,
      endDate: null,
    });
  });
  it("stops at the end with the end's years and date", () => {
    assert.deepEqual(ageAtPosition(life, "organization", 60, "custom"), {
      kind: "organization",
      years: 45,
      ended: true,
      endDate: "4 ABY",
    });
  });
  it("still counts an age at the end itself", () => {
    assert.deepEqual(ageAtPosition(life, "character", 45, "custom"), {
      kind: "character",
      years: 45,
      ended: false,
      endDate: null,
    });
  });
});

describe("ageAtPosition for a character who dies and returns", () => {
  // Born at -2 (2 BBY), dies at 4 ABY, returns at 8 ABY, dies for good at 30 ABY.
  const life = {
    start: -2,
    end: 30,
    endDate: "30 ABY",
    deaths: [
      { at: 4, date: "4 ABY", until: 8 },
      { at: 30, date: "30 ABY", until: null },
    ],
  };
  it("keeps counting from the start while dead before the return, and notes the death", () => {
    assert.deepEqual(ageAtPosition(life, "character", 6, "custom"), {
      kind: "character",
      years: 8,
      ended: false,
      endDate: null,
      endBeforeReturn: { date: "4 ABY" },
    });
  });
  it("counts from the start with no note once returned", () => {
    assert.deepEqual(ageAtPosition(life, "character", 10, "custom"), {
      kind: "character",
      years: 12,
      ended: false,
      endDate: null,
    });
  });
  it("counts a moment at the return itself as alive again", () => {
    assert.deepEqual(ageAtPosition(life, "character", 8, "custom"), {
      kind: "character",
      years: 10,
      ended: false,
      endDate: null,
    });
  });
  it("stops at the final death", () => {
    assert.deepEqual(ageAtPosition(life, "character", 35, "custom"), {
      kind: "character",
      years: 32,
      ended: true,
      endDate: "30 ABY",
    });
  });
});

describe("ageText", () => {
  it("words character and organization ages", () => {
    assert.deepEqual(
      [
        { kind: "character", years: 22, ended: false, endDate: null },
        { kind: "character", years: 0, ended: false, endDate: null },
        { kind: "character", years: 45, ended: true, endDate: "4 ABY" },
        { kind: "organization", years: 1, ended: false, endDate: null },
        { kind: "organization", years: 25, ended: false, endDate: null },
        { kind: "organization", years: 30, ended: true, endDate: "4 ABY" },
        { kind: "organization", years: 0, ended: true, endDate: "4 ABY" },
      ].map((age) => ageText(age as AgeValue)),
      [
        "age 22",
        "under a year old",
        "died at 45, in 4 ABY",
        "founded 1 year earlier",
        "founded 25 years earlier",
        "dissolved after 30 years",
        "dissolved within a year",
      ],
    );
  });
});

describe("ageText extra wording", () => {
  it("words an organization that has not ended and is under a year old", () => {
    assert.equal(
      ageText({ kind: "organization", years: 0, ended: false, endDate: null }),
      "founded less than a year earlier",
    );
  });
  it("words a character who died under a year old", () => {
    assert.equal(
      ageText({ kind: "character", years: 0, ended: true, endDate: "4 ABY" }),
      "died under a year old, in 4 ABY",
    );
  });
  it("omits the date for an ended character with no end date", () => {
    assert.equal(
      ageText({ kind: "character", years: 45, ended: true, endDate: null }),
      "died at 45",
    );
  });
  it("words a counting age with the death a later return undoes", () => {
    assert.deepEqual(
      [
        {
          kind: "character",
          years: 8,
          ended: false,
          endDate: null,
          endBeforeReturn: { date: "4 ABY" },
        },
        {
          kind: "character",
          years: 0,
          ended: false,
          endDate: null,
          endBeforeReturn: { date: "4 ABY" },
        },
        {
          kind: "character",
          years: 8,
          ended: false,
          endDate: null,
          endBeforeReturn: { date: null },
        },
        {
          kind: "organization",
          years: 30,
          ended: false,
          endDate: null,
          endBeforeReturn: { date: "4 ABY" },
        },
      ].map((age) => ageText(age as AgeValue)),
      [
        "age 8, died 4 ABY",
        "under a year old, died 4 ABY",
        "age 8, dead",
        "founded 30 years earlier, dissolved 4 ABY",
      ],
    );
  });
});

describe("periodsOverlap", () => {
  it("lets a membership that ends at an event touch one that starts there", () => {
    assert.equal(
      periodsOverlap({ start: 0, end: 3 }, { start: 3, end: null }),
      false,
    );
  });
  it("treats two open memberships as overlapping", () => {
    assert.equal(
      periodsOverlap({ start: null, end: null }, { start: null, end: null }),
      true,
    );
  });
  it("detects a period that starts strictly before the other ends", () => {
    assert.equal(
      periodsOverlap({ start: 0, end: 3 }, { start: 2, end: 8 }),
      true,
    );
  });
  it("keeps two separate periods apart", () => {
    assert.equal(
      periodsOverlap({ start: 0, end: 1 }, { start: 2, end: 3 }),
      false,
    );
  });
});

describe("findMembershipOverlaps", () => {
  const membership = (
    id: string,
    source: string,
    target: string,
    start: number | null,
    end: number | null,
  ) => ({
    id,
    kind: "membership",
    sourceEntityId: source,
    targetEntityId: target,
    period: { start, end },
  });
  it("pairs overlapping memberships of one character and organization, ignoring general relationships and other pairs", () => {
    assert.deepEqual(
      findMembershipOverlaps([
        membership("b", "leia", "alliance", 2, 8),
        membership("a", "leia", "alliance", 0, 4),
        membership("c", "leia", "alliance", 8, null),
        membership("d", "han", "alliance", 0, 10),
        {
          id: "g",
          kind: "general",
          sourceEntityId: "leia",
          targetEntityId: "alliance",
          period: { start: 0, end: 10 },
        },
      ]),
      [["a", "b"]],
    );
  });
});

describe("ageKind", () => {
  it("gives ages to characters and organizations only", () => {
    assert.deepEqual(
      ["CHARACTER", "ORGANIZATION", "LOCATION", "ITEM"].map(ageKind),
      ["character", "organization", null, null],
    );
  });
});
