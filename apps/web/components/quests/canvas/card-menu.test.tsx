import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { pathRows } from "@/lib/quests/flow";
import { quietRelay } from "@/lib/quests/test-fixtures";
import { CardMenuAt } from "./card-menu";

async function openMenu(
  title: string,
  options: { count?: number; readOnly?: boolean; leadsNowhere?: boolean } = {},
) {
  const quest = quietRelay();
  const node = quest.nodes.find((card) => card.title === title)!;
  const rows = pathRows(quest, node.id).map((row) =>
    options.leadsNowhere ? { ...row, toNodeId: null } : row,
  );
  const actions = {
    onClose: vi.fn(),
    onOpenConversation: vi.fn(),
    onAddNext: vi.fn(),
    onAddOption: vi.fn(),
    onAddOutcome: vi.fn(),
    onDelete: vi.fn(),
  };
  render(
    <CardMenuAt
      open
      point={{ x: 10, y: 10 }}
      node={node}
      rows={rows}
      count={options.count ?? 1}
      readOnly={options.readOnly ?? false}
      full={false}
      {...actions}
    />,
  );
  const items = await screen.findAllByRole("menuitem");
  return { node, rows, actions, items, names: items.map((i) => i.textContent) };
}

describe("a card's menu", () => {
  it("opens and adds an outcome to the conversation of a conversation card", async () => {
    const { node, actions, items, names } =
      await openMenu("Fenn asks for help");
    expect(names).toEqual(["Open conversation", "Add outcome", "Delete card"]);
    fireEvent.click(items[0]!);
    expect(actions.onOpenConversation).toHaveBeenCalledWith(
      node.conversation!.slug,
    );
    fireEvent.click(items[1]!);
    expect(actions.onAddOutcome).toHaveBeenCalledWith(node.id);
  });

  it("adds a choice to a choice card", async () => {
    const { node, actions, items, names } = await openMenu(
      "The airlock is sealed",
    );
    expect(names).toEqual(["Add choice", "Delete card"]);
    fireEvent.click(items[0]!);
    expect(actions.onAddOption).toHaveBeenCalledWith(node.id);
  });

  it("adds the next card to a step that leads nowhere yet", async () => {
    const { rows, actions, items, names } = await openMenu(
      "Fly to Relay Nine",
      {
        leadsNowhere: true,
      },
    );
    expect(names).toEqual([
      "Step",
      "Choice",
      "Conversation",
      "Ending",
      "Delete card",
    ]);
    fireEvent.click(items[3]!);
    expect(actions.onAddNext).toHaveBeenCalledWith("ENDING", rows[0]);
  });

  it("only deletes when several cards are selected", async () => {
    const { actions, items, names } = await openMenu("Fenn asks for help", {
      count: 3,
    });
    expect(names).toEqual(["Delete 3 cards"]);
    fireEvent.click(items[0]!);
    expect(actions.onDelete).toHaveBeenCalled();
  });

  it("only opens the conversation in a read-only world", async () => {
    const { names } = await openMenu("Fenn asks for help", { readOnly: true });
    expect(names).toEqual(["Open conversation"]);
  });

  it("opens the card's conversation for a reader who selected several cards", async () => {
    const { names } = await openMenu("Fenn asks for help", {
      readOnly: true,
      count: 2,
    });
    expect(names).toEqual(["Open conversation"]);
  });
});
