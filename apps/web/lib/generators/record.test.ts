import { expect, it } from "vitest";
import { createRequest, draftFrom } from "./record";
import type { ResultPart } from "./result";

const line = (label: string, text: string, secret = false): ResultPart => ({
  part: { key: label, label, secret, write: () => ({ text }) },
  text,
});
const PARTS = [
  line("Name", "Maren Vale"),
  line("Role", "Keeps the ferry."),
  line("Looks", "Tall."),
  line("Secret", "Sank the ferry.", true),
];

it("keeps a character's secret line out of the description", () => {
  const { path, body } = createRequest(
    "my-world",
    "CHARACTER",
    draftFrom(PARTS, "CHARACTER"),
  );
  expect(path).toBe("/projects/my-world/entities");
  expect(body).toEqual({
    type: "CHARACTER",
    name: "Maren Vale",
    summary: "Keeps the ferry.",
    description: "**Looks:** Tall.",
    secrets: "**Secret:** Sank the ferry.",
    secret: false,
  });
});

it("puts a quest's lines, secret ones too, in the notes only authors see", () => {
  const { path, body } = createRequest(
    "my-world",
    "QUEST",
    draftFrom(PARTS, "QUEST"),
  );
  expect(path).toBe("/projects/my-world/quests");
  expect(body).toEqual({
    name: "Maren Vale",
    summary: "Keeps the ferry.",
    notes: "**Looks:** Tall.\n\n**Secret:** Sank the ferry.",
  });
});

it("hides a lore article that holds a secret line", () => {
  const { path, body } = createRequest(
    "my-world",
    "LORE",
    draftFrom(PARTS, "LORE"),
  );
  expect(path).toBe("/projects/my-world/lore");
  expect(body).toEqual({
    title: "Maren Vale",
    content:
      "**Role:** Keeps the ferry.\n\n**Looks:** Tall.\n\n**Secret:** Sank the ferry.",
    secret: true,
  });
});

it("saves an item under the custom type chosen", () => {
  const { body } = createRequest(
    "my-world",
    "ITEM",
    draftFrom(PARTS, "ITEM"),
    "type-1",
  );
  expect(body).toMatchObject({ type: "ITEM", item: { itemTypeId: "type-1" } });
});
