import { describe, expect, it } from "vitest";
import type { Quest } from "@loreum/types";
import { CARD_WIDTH, cardHeight } from "./flow";
import { readingOrder, tidyLayout } from "./layout";
import { card, path, questOf, quietRelay } from "./test-fixtures";

function overlaps(
  quest: Quest,
  layout: Map<string, { x: number; y: number }>,
): string[] {
  const boxes = quest.nodes.map((node) => ({
    id: node.id,
    ...layout.get(node.id)!,
    height: cardHeight(quest, node),
  }));
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter(
        (b) =>
          a.x < b.x + CARD_WIDTH &&
          b.x < a.x + CARD_WIDTH &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height,
      )
      .map((b) => `${a.id} and ${b.id}`),
  );
}

describe("tidying up", () => {
  it("puts every card to the right of the cards that lead to it", () => {
    const quest = quietRelay();
    const layout = tidyLayout(quest);
    expect(
      quest.paths
        .filter((p) => p.toNodeId !== null)
        .filter(
          (p) =>
            layout.get(p.fromNodeId)!.x + CARD_WIDTH >=
            layout.get(p.toNodeId!)!.x,
        ),
    ).toEqual([]);
  });

  it("leaves no two cards overlapping", () => {
    const quest = quietRelay();
    expect(overlaps(quest, tidyLayout(quest))).toEqual([]);
  });

  it("lays out a quest that loops back to an earlier card", () => {
    const quest = questOf(
      [
        card("gate", "STEP", "The gate"),
        card("riddle", "CHOICE", "The riddle"),
        card("vault", "ENDING", "The vault"),
      ],
      [
        path("p1", "gate", "riddle"),
        path("wrong", "riddle", "gate", { label: "Wrong" }),
        path("right", "riddle", "vault", { label: "Right", sortOrder: 1 }),
      ],
    );
    const layout = tidyLayout(quest);
    expect(["gate", "riddle", "vault"].map((id) => layout.get(id)!.x)).toEqual([
      0, 280, 560,
    ]);
  });

  it("orders cards by the options that lead to them", () => {
    const quest = questOf(
      [
        card("low", "ENDING", "Second option", { x: 300, y: 0 }),
        card("high", "ENDING", "First option", { x: 300, y: 500 }),
        card("pick", "CHOICE", "Pick"),
      ],
      [
        path("one", "pick", "high", { label: "One" }),
        path("two", "pick", "low", { label: "Two", sortOrder: 1 }),
      ],
    );
    const layout = tidyLayout(quest);
    expect(layout.get("high")!.y).toBeLessThan(layout.get("low")!.y);
  });

  it("keeps cards that nothing connects apart from the rest", () => {
    const quest = quietRelay();
    quest.nodes.push(
      card("idea", "STEP", "An idea"),
      card("other", "STEP", "Another idea"),
    );
    const layout = tidyLayout(quest);
    expect(layout.size).toBe(quest.nodes.length);
    expect(overlaps(quest, layout)).toEqual([]);
  });

  it("gives an empty quest nothing to place", () => {
    expect(tidyLayout(questOf([], []))).toEqual(new Map());
  });
});

describe("the list of cards", () => {
  it("follows the quest from its start, with the endings last", () => {
    expect(readingOrder(quietRelay()).map((node) => node.id)).toEqual([
      "fenn",
      "fly",
      "airlock",
      "board",
      "sable",
      "refused",
      "restored",
      "escapes",
    ]);
  });
});
