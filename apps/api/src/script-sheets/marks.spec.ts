import { describe, expect, it } from "vitest";
import { compareMarks } from "./marks";

const none = { missing: [], extra: [] };

describe("Comparing a translation's marks with its original's", () => {
  it.each([
    [
      "variables in another order",
      "Hello {player}, you owe {gold}.",
      "Vous devez {gold}, {player}.",
    ],
    ["the same tags", "<i>Run!</i> [b]Now[/b]", "[b]Vite[/b], <i>cours !</i>"],
    [
      "a plural with its words translated",
      "{count, plural, one {# step} other {# steps}}",
      "{count, plural, one {# pas} other {# pas}}",
    ],
    ["the same emphasis", "You *swore* it.", "Tu l'as *juré*."],
    ["a snake_case word that was translated", "The snake_case word", "Le mot"],
    ["a percentage", "I am 100% sure.", "Je suis sûr à 100 %."],
    ["a comparison sign", "Level < 5 and > 3", "Niveau 4"],
  ])("accepts %s", (_case, original, translation) => {
    expect(compareMarks(original, translation)).toEqual(none);
  });

  it("names a misspelled variable as missing and the new one as extra", () => {
    expect(
      compareMarks("Welcome back, {player}.", "Bon retour, {joueur}."),
    ).toEqual({ missing: ["{player}"], extra: ["{joueur}"] });
  });

  it("names each tag, placeholder, and emphasis mark that is missing", () => {
    expect(compareMarks("<b>%s</b> **now**, %1$d", "maintenant")).toEqual({
      missing: ["<b>", "</b>", "%s", "%1$d", "**", "**"],
      extra: [],
    });
  });

  it("treats a brace that is never closed as text", () => {
    expect(compareMarks("A { brace and %s", "Une { et %s")).toEqual(none);
  });

  it("are compared quickly in texts made of nothing else", () => {
    // As long as a cell gets: every mark differs from the other text's.
    const original = Array.from({ length: 5_000 }, (_, i) => `{${i}}`).join("");
    const start = performance.now();

    for (let row = 0; row < 20; row += 1)
      compareMarks(original, "* ".repeat(16_000));

    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
