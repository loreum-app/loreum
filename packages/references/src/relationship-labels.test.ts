import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  familyFromLabels,
  familyLabels,
  familyMeaning,
  familyUnsettled,
  genderColumn,
  labelReadsAsPhrase,
  relabelCandidates,
  relabelFor,
  sameLabel,
  sideLabel,
  suggestedPronouns,
  suggestLabels,
  LABEL_PAIRS,
} from "./relationship-labels";

describe("genderColumn", () => {
  it("reads male and female words ignoring case and surrounding spaces", () => {
    assert.deepEqual(
      [
        "Male",
        " man ",
        "BOY",
        "Masculine",
        "female",
        "Woman",
        " girl",
        "FEMININE",
      ].map(genderColumn),
      ["male", "male", "male", "male", "female", "female", "female", "female"],
    );
  });
  it("treats empty and any other text as neutral", () => {
    assert.deepEqual(
      [
        null,
        undefined,
        "",
        "Nonbinary",
        "Agender",
        "Droid (masculine programming)",
      ].map(genderColumn),
      ["neutral", "neutral", "neutral", "neutral", "neutral", "neutral"],
    );
  });
});

describe("suggestedPronouns", () => {
  it("offers he/him and she/her for male and female genders and nothing otherwise", () => {
    assert.deepEqual(
      ["Male", " woman", "Nonbinary", "", null].map(suggestedPronouns),
      ["he/him", "she/her", null, null, null],
    );
  });
});

describe("LABEL_PAIRS", () => {
  it("holds the eighteen rows of the pair table", () => {
    assert.equal(LABEL_PAIRS.length, 18);
    assert.deepEqual(LABEL_PAIRS[0], {
      source: { male: "Father of", female: "Mother of", neutral: "Parent of" },
      target: { male: "Son of", female: "Daughter of", neutral: "Child of" },
      family: "parent",
    });
    assert.deepEqual(LABEL_PAIRS[10], {
      source: { male: "Master of", female: "Master of", neutral: "Master of" },
      target: {
        male: "Apprentice of",
        female: "Apprentice of",
        neutral: "Apprentice of",
      },
    });
  });
});

describe("suggestLabels", () => {
  it("pre-fills the daughter's side of a father's label", () => {
    assert.deepEqual(suggestLabels("Father of", "Male", "Female"), {
      label: "Father of",
      targetLabel: "Daughter of",
    });
  });
  it("uses the source's gender for the source word and the neutral word for an ungendered target", () => {
    assert.deepEqual(suggestLabels("father of", "Female", null), {
      label: "Mother of",
      targetLabel: "Child of",
    });
  });
  it("reads a label from the child's side the other way round", () => {
    assert.deepEqual(suggestLabels("Son of", "Male", "Female"), {
      label: "Son of",
      targetLabel: "Mother of",
    });
  });
  it("gives symmetric rows the same word family on both sides", () => {
    assert.deepEqual(suggestLabels("Married to", "Male", "Female"), {
      label: "Married to",
      targetLabel: "Married to",
    });
    assert.deepEqual(suggestLabels("Sibling of", "Male", "Female"), {
      label: "Brother of",
      targetLabel: "Sister of",
    });
  });
  it("suggests the apprentice's side for a one-word master row", () => {
    assert.deepEqual(suggestLabels("Apprentice of", "Female", "Male"), {
      label: "Apprentice of",
      targetLabel: "Master of",
    });
  });
  it("suggests nothing for a label outside the table", () => {
    assert.equal(suggestLabels("Rival of", "Male", "Male"), null);
  });
});

describe("relabelFor", () => {
  it("moves a gendered word to the new column", () => {
    assert.equal(relabelFor("Son of", "Male", "Female"), "Daughter of");
  });
  it("matches the old word ignoring case and spacing", () => {
    assert.equal(relabelFor("  sister OF ", "Female", "Male"), "Brother of");
  });
  it("returns null for a label that is not the old gender's word", () => {
    assert.deepEqual(
      [
        relabelFor("Son of", "Female", "Male"),
        relabelFor("Companion of", "Male", "Female"),
      ],
      [null, null],
    );
  });
  it("returns null when the gender stays in the same column or the word does not change", () => {
    assert.deepEqual(
      [
        relabelFor("Son of", "Male", "Man"),
        relabelFor("Master of", "Male", "Female"),
      ],
      [null, null],
    );
  });
});

describe("relabelCandidates", () => {
  const luke = "luke";
  const rels = [
    {
      id: "r1",
      sourceEntityId: "anakin",
      targetEntityId: luke,
      label: "Father of",
      targetLabel: "Son of",
    },
    {
      id: "r2",
      sourceEntityId: luke,
      targetEntityId: "leia",
      label: "Brother of",
      targetLabel: "Sister of",
    },
    {
      id: "r3",
      sourceEntityId: luke,
      targetEntityId: "ben",
      label: "Apprentice of",
      targetLabel: "Master of",
    },
    {
      id: "r4",
      sourceEntityId: "vader",
      targetEntityId: luke,
      label: "Father of",
      targetLabel: null,
    },
    {
      id: "r5",
      sourceEntityId: luke,
      targetEntityId: "han",
      label: "Son-in-law of",
      targetLabel: null,
    },
  ];
  it("proposes the female words for the male words on the character's own side", () => {
    assert.deepEqual(relabelCandidates(luke, "Male", "Female", rels), [
      {
        relationshipId: "r1",
        side: "target",
        from: "Son of",
        to: "Daughter of",
        otherEntityId: "anakin",
      },
      {
        relationshipId: "r2",
        side: "source",
        from: "Brother of",
        to: "Sister of",
        otherEntityId: "leia",
      },
    ]);
  });
  it("leaves the other side of a one-way relationship alone", () => {
    assert.deepEqual(relabelCandidates(luke, "Male", "Female", [rels[3]!]), []);
  });
  it("offers the gendered word when a gender is set for the first time", () => {
    assert.deepEqual(
      relabelCandidates(luke, null, "Male", [
        { ...rels[0]!, targetLabel: "Child of" },
      ]),
      [
        {
          relationshipId: "r1",
          side: "target",
          from: "Child of",
          to: "Son of",
          otherEntityId: "anakin",
        },
      ],
    );
  });
  it("offers nothing when the gender stays in the same column", () => {
    assert.deepEqual(relabelCandidates(luke, "Nonbinary", "Agender", rels), []);
  });
  it("yields both sides of a relationship from the character to itself, source first", () => {
    assert.deepEqual(
      relabelCandidates("x", "Male", "Female", [
        {
          id: "s",
          sourceEntityId: "x",
          targetEntityId: "x",
          label: "Brother of",
          targetLabel: "Son of",
        },
      ]),
      [
        {
          relationshipId: "s",
          side: "source",
          from: "Brother of",
          to: "Sister of",
          otherEntityId: "x",
        },
        {
          relationshipId: "s",
          side: "target",
          from: "Son of",
          to: "Daughter of",
          otherEntityId: "x",
        },
      ],
    );
  });
});

describe("sameLabel", () => {
  it("compares labels ignoring case and surrounding spaces", () => {
    assert.deepEqual(
      [
        sameLabel(" Father of ", "father OF"),
        sameLabel("Father of", "Mother of"),
      ],
      [true, false],
    );
  });
});

describe("sideLabel", () => {
  it("reads each side of a relationship with its own label", () => {
    const rel = { label: "Father of", targetLabel: "Son of" };
    assert.deepEqual(
      [sideLabel(rel, "source"), sideLabel(rel, "target")],
      ["Father of", "Son of"],
    );
  });
  it("gives no label on the target side of a relationship saved with only the source's label", () => {
    const rel = { label: "Father of", targetLabel: null };
    assert.deepEqual(
      [sideLabel(rel, "source"), sideLabel(rel, "target")],
      ["Father of", null],
    );
  });
});

describe("labelReadsAsPhrase", () => {
  it("rejects a single word and accepts a phrase", () => {
    assert.deepEqual(
      [
        labelReadsAsPhrase("Leader"),
        labelReadsAsPhrase(" Leader "),
        labelReadsAsPhrase("Leader of"),
      ],
      [false, false, true],
    );
  });
});

describe("familyFromLabels", () => {
  it("reads what the source is to the target from the built-in words", () => {
    const pairs: [string, string | null][] = [
      ["Father of", "Daughter of"],
      ["Son of", "Mother of"],
      ["adopted child of", "Adoptive parent of"],
      ["Stepmother of", "Stepson of"],
      ["Foster father of", "Foster child of"],
      ["Husband of", "Wife of"],
      ["Married to", "Married to"],
      ["Partner of", "Partner of"],
      ["Half-sister of", "Half-brother of"],
      ["Sister of", "Brother of"],
      ["Mother of", null],
    ];
    assert.deepEqual(
      pairs.map(([label, targetLabel]) =>
        familyFromLabels({ label, targetLabel }),
      ),
      [
        "parent",
        "child",
        "adoptive_child",
        "step_parent",
        "foster_parent",
        "partner",
        "partner",
        "partner",
        "sibling",
        "sibling",
        "parent",
      ],
    );
  });
  it("says nothing for words of its own, other pairs, and sides that disagree", () => {
    const pairs: [string, string][] = [
      ["Sworn father of", "Sworn son of"],
      ["Father of", "Adopted son of"],
      ["Father of", "Father of"],
      ["Father of", "Betrayed by"],
      ["Mentor of", "Mentored by"],
      ["Grandfather of", "Grandson of"],
    ];
    assert.deepEqual(
      pairs.map(([label, targetLabel]) =>
        familyFromLabels({ label, targetLabel }),
      ),
      [null, null, null, null, null, null],
    );
  });
});

describe("familyMeaning", () => {
  it("puts the author's choice before the labels", () => {
    const labels = { label: "Father of", targetLabel: "Son of" };
    assert.deepEqual(
      [null, "none" as const, "adoptive_parent" as const].map((family) =>
        familyMeaning({ ...labels, family }),
      ),
      ["parent", null, "adoptive_parent"],
    );
  });
});

describe("familyUnsettled", () => {
  it("waits for an author only when the labels are their own or disagree", () => {
    const unsettled = (
      label: string,
      targetLabel: string | null,
      family: "none" | null = null,
    ) => familyUnsettled({ label, targetLabel, family });
    assert.deepEqual(
      [
        unsettled("Sire of", "Get of"),
        unsettled("Father of", "Adopted son of"),
        unsettled("Mentor of", "Taught by"),
        unsettled("Father of", "Son of"),
        unsettled(" mentor of", "Mentored by"),
        unsettled("Mentor of", null),
        unsettled("Sire of", "Get of", "none"),
      ],
      [true, true, true, false, false, false, false],
    );
  });
});

describe("familyLabels", () => {
  it("gives each side the word for its gender, and nothing without a built-in pair", () => {
    assert.deepEqual(
      [
        familyLabels("child", "Male", "Female"),
        familyLabels("partner", "Male", null),
        familyLabels("other_parent", null, null),
      ],
      [
        { label: "Son of", targetLabel: "Mother of" },
        { label: "Husband of", targetLabel: "Spouse of" },
        null,
      ],
    );
  });
});
