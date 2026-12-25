import { describe, expect, it } from "vitest";
import {
  markOfHeading,
  markOfName,
  markOfProperty,
  markOfTitle,
} from "./hiding-words";

describe("markOfProperty", () => {
  it.each([
    ["hidden_from_players", "true"],
    ["player_visible", "false"],
    ["known_to_players", "false"],
    ["playersKnow", "no"],
    ["revealed", "false"],
    ["revealed to the party", "no"],
    ["geheim", "ja"],
    ["Entwurf", "wahr"],
    ["veröffentlicht", "nein"],
    ["privé", "oui"],
    ["publié", "non"],
    ["brouillon", "vrai"],
    ["secreto", "sí"],
    ["publicado", "no"],
    ["borrador", "verdadero"],
    ["segreto", "sì"],
    ["pubblicato", "falso"],
    ["rascunho", "sim"],
    ["público", "não"],
    ["status", "Entwurf"],
    ["estado", "borrador"],
    ["stato", "bozza"],
    ["visibilité", "privée"],
    ["visibility", "nur für den Spielleiter"],
  ])("reads %s: %s as hidden", (name, value) => {
    expect(markOfProperty(name, value)).toBe("hidden");
  });

  it.each([
    ["revealed", "true"],
    ["player visible", "yes"],
    ["hidden from players", "false"],
    ["veröffentlicht", "ja"],
    ["publié", "oui"],
    ["segreto", "no"],
    ["estado", "publicado"],
  ])("reads %s: %s as open", (name, value) => {
    expect(markOfProperty(name, value)).toBe("open");
  });

  it.each([
    ["estado", "muerto"],
    ["status", "missing"],
    ["keeper", "Ana"],
    ["master", "Yes"],
    ["players", "4"],
    ["age", "no"],
  ])("reads %s: %s as a fact", (name, value) => {
    expect(markOfProperty(name, value)).toBeNull();
  });
});

describe("markOfName", () => {
  it.each([
    "Keeper notes",
    "Keeper's secrets",
    "Referee",
    "Referee only",
    "OOC",
    "Not for players",
    "What the players don't know",
    "Spielleiternotizen",
    "SL-Notizen",
    "Meisterinformationen",
    "Nur für den Spielleiter",
    "Geheimnisse",
    "Entwürfe",
    "Notes du MJ",
    "Notes pour le meneur",
    "Brouillons",
    "Caché",
    "Notas del máster",
    "Solo para el DJ",
    "Secretos",
    "Borradores",
    "Note del master",
    "Appunti per il narratore",
    "Bozze",
    "Notas do mestre",
    "Apenas para o mestre",
    "Rascunhos",
  ])("reads %s as hidden", (name) => {
    expect(markOfName(name)).toBe("hidden");
  });

  it.each(["MJ", "Secret societies", "Geheimbünde", "Sociedades secretas"])(
    "reads %s as unclear",
    (name) => {
      expect(markOfName(name)).toBe("unclear");
    },
  );

  it.each([
    "Keeper",
    "Jedi Master",
    "Cache",
    "Notes",
    "Players",
    "Master plan",
    "Secretary",
    "Private eye agency of Ana",
  ])("reads %s as an ordinary name", (name) => {
    expect(markOfName(name)).toBeNull();
  });
});

it("takes a heading that is only Keeper for the person who runs the game", () => {
  expect(markOfHeading("The Keeper")).toBe("unclear");
  expect(markOfHeading("The keeper of the gate")).toBeNull();
});

describe("markOfTitle", () => {
  it.each([
    ["The hatch (draft)", "hidden"],
    ["[GM] The hatch", "hidden"],
    ["GM - The hatch", "hidden"],
    ["The hatch – Spoiler", "hidden"],
    ["GM: The hatch", "hidden"],
    ["Die Luke (Entwurf)", "hidden"],
    ["Secrets", "hidden"],
    ["MJ - The hatch", "unclear"],
    ["hatch_secret", "unclear"],
    ["gm-the-hatch", "unclear"],
    ["The Secret Door", null],
    ["MJ", null],
    ["Mara Voss", null],
    ["Spider-Man", null],
    ["Mara (pilot)", null],
  ])("reads %s as %s", (title, mark) => {
    expect(markOfTitle(title)).toBe(mark);
  });
});
