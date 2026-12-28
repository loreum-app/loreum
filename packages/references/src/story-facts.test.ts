import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyOutcome,
  conditionHolds,
  factNameKey,
  factPhrase,
  factValueProblem,
  factValueText,
  newFactName,
  readFactValue,
  readPhrase,
  readsAs,
  type FactCondition,
  type FactOutcome,
  type FactRef,
} from "./story-facts";

const key: FactRef = {
  id: "f-key",
  name: "The player has the vault key",
  type: "BOOLEAN",
  startValue: false,
};
const approval: FactRef = {
  id: "f-approval",
  name: "Approval",
  type: "NUMBER",
  startValue: 0,
};
const faction: FactRef = {
  id: "f-faction",
  name: "Faction",
  type: "TEXT",
  startValue: "",
};
const byKey = (...facts: FactRef[]) =>
  new Map(facts.map((fact) => [factNameKey(fact.name), fact]));

describe("conditions and outcomes in words", () => {
  const conditions: [FactCondition, string][] = [
    [
      { fact: key, operator: "EQUALS", value: true },
      "The player has the vault key",
    ],
    [
      { fact: key, operator: "EQUALS", value: false },
      "The player has the vault key: no",
    ],
    [{ fact: approval, operator: "EQUALS", value: 5 }, "Approval is 5"],
    [{ fact: approval, operator: "NOT_EQUALS", value: 5 }, "Approval is not 5"],
    [
      { fact: approval, operator: "AT_LEAST", value: -2.5 },
      "Approval is at least -2.5",
    ],
    [
      { fact: approval, operator: "AT_MOST", value: 5 },
      "Approval is at most 5",
    ],
    [
      { fact: approval, operator: "MORE_THAN", value: 5 },
      "Approval is more than 5",
    ],
    [
      { fact: approval, operator: "LESS_THAN", value: 5 },
      "Approval is less than 5",
    ],
    [
      { fact: faction, operator: "EQUALS", value: "The Guild" },
      'Faction is "The Guild"',
    ],
    [
      { fact: faction, operator: "NOT_EQUALS", value: 'x" is "y' },
      'Faction is not "x" is "y"',
    ],
  ];
  const outcomes: [FactOutcome, string][] = [
    [
      { fact: key, operator: "SET", value: false },
      "The player has the vault key: no",
    ],
    [{ fact: approval, operator: "SET", value: 5 }, "Approval becomes 5"],
    [{ fact: approval, operator: "ADD", value: 5 }, "Approval goes up by 5"],
    [
      { fact: approval, operator: "SUBTRACT", value: 5 },
      "Approval goes down by 5",
    ],
    [
      { fact: faction, operator: "SET", value: "Guild" },
      'Faction becomes "Guild"',
    ],
  ];

  it("say what each one checks or changes, and read back the same", () => {
    const facts = byKey(key, approval, faction);
    for (const [condition, words] of conditions) {
      assert.equal(factPhrase(condition), words);
      assert.deepEqual(readPhrase(facts, words, "condition"), condition);
    }
    for (const [outcome, words] of outcomes) {
      assert.equal(factPhrase(outcome), words);
      assert.deepEqual(readPhrase(facts, words, "outcome"), outcome);
    }
  });

  it("read a fact's name ignoring case and spaces around it", () => {
    assert.equal(
      readPhrase(byKey(key), " the player has the VAULT key ", "condition")
        ?.fact,
      key,
    );
  });

  it("read a yes/no fact whose name looks like a comparison as that fact", () => {
    const lookalike = { ...key, name: "Approval is at least 5" };
    assert.deepEqual(
      readPhrase(
        byKey(approval, lookalike),
        "Approval is at least 5",
        "condition",
      ),
      { fact: lookalike, operator: "EQUALS", value: true },
    );
  });

  it("name nothing when the fact is unknown, or holds another type", () => {
    const facts = byKey(approval, faction);
    for (const phrase of [
      "Persuasion 14 or higher",
      "Approval",
      "Approval is high",
      "Mood is 5",
      "Faction is 5",
    ]) {
      assert.equal(readPhrase(facts, phrase, "condition"), null, phrase);
    }
  });
});

describe("values of a fact", () => {
  it("suit the fact's type", () => {
    assert.equal(factValueProblem("BOOLEAN", true), null);
    assert.equal(factValueProblem("BOOLEAN", "true"), "must be yes or no");
    assert.equal(factValueProblem("NUMBER", -2.125), null);
    assert.equal(factValueProblem("NUMBER", 1_000_000_000), null);
    assert.equal(
      factValueProblem("NUMBER", 1_000_000_001),
      "must be between -1,000,000,000 and 1,000,000,000",
    );
    assert.equal(
      factValueProblem("NUMBER", 0.0001),
      "can have at most 3 decimals",
    );
    assert.equal(factValueProblem("NUMBER", NaN), "must be a number");
    assert.equal(factValueProblem("TEXT", ""), null);
    assert.equal(
      factValueProblem("TEXT", "x".repeat(201)),
      "can be at most 200 characters",
    );
    assert.equal(factValueProblem("TEXT", 5), "must be text");
  });

  it("are stored as text and read back", () => {
    assert.equal(factValueText(0.001), "0.001");
    assert.equal(factValueText(1_000_000_000), "1000000000");
    assert.equal(readFactValue("NUMBER", "-2.5"), -2.5);
    assert.equal(readFactValue("BOOLEAN", "false"), false);
    assert.equal(readFactValue("TEXT", "true"), "true");
  });

  it("add up without the error of binary fractions", () => {
    assert.equal(applyOutcome(0.1, { operator: "ADD", value: 0.2 }), 0.3);
    assert.equal(applyOutcome(0.3, { operator: "SUBTRACT", value: 0.3 }), 0);
    assert.equal(applyOutcome(7, { operator: "SET", value: 1 }), 1);
  });

  it("meet a comparison at its edge only when the edge is included", () => {
    const at = (operator: FactCondition["operator"]) =>
      conditionHolds(5, { operator, value: 5 });
    assert.deepEqual(
      [
        at("AT_LEAST"),
        at("AT_MOST"),
        at("MORE_THAN"),
        at("LESS_THAN"),
        at("EQUALS"),
        at("NOT_EQUALS"),
      ],
      [true, true, false, false, true, false],
    );
  });
});

describe("the name of a new fact", () => {
  it("leaves out that the fact is not true", () => {
    assert.equal(newFactName(" Met the smith: no "), "Met the smith");
    assert.equal(newFactName("Met the smith"), "Met the smith");
    assert.equal(newFactName(": no"), ": no");
  });
});

describe("two facts whose words could be mixed up", () => {
  const fact = (name: string, type: FactRef["type"] = "BOOLEAN") => ({
    name,
    type,
  });
  const cases: [string, ReturnType<typeof fact>, ReturnType<typeof fact>][] = [
    [
      "a yes/no fact named like a number's condition",
      fact("approval IS at least 5"),
      fact("Approval", "NUMBER"),
    ],
    [
      "a yes/no fact named like a text's outcome",
      fact('Faction becomes "Guild"'),
      fact("Faction", "TEXT"),
    ],
    [
      "a text named like the start of another's condition",
      fact('Faction is "x', "TEXT"),
      fact("Faction", "TEXT"),
    ],
  ];
  for (const [what, a, b] of cases) {
    it(`are ${what}`, () => {
      assert.deepEqual([readsAs(a, b), readsAs(b, a)], [true, true]);
    });
  }

  it("aren't facts whose words only look alike", () => {
    const apart: typeof cases = [
      ["no number", fact("Approval is high"), fact("Approval", "NUMBER")],
      ["no quotes", fact("Faction is Guild"), fact("Faction", "TEXT")],
      ["no value", fact("Approval is", "NUMBER"), fact("Approval", "NUMBER")],
      ["yes and no", fact("Met"), fact("Met: no")],
    ];
    assert.deepEqual(
      apart.filter(([, a, b]) => readsAs(a, b) || readsAs(b, a)),
      [],
    );
  });
});
