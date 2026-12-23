import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AddCardMenuAt } from "./add-card-menu";

describe("the menu where a path is dropped", () => {
  it("adds the chosen kind of card and closes", async () => {
    const onAdd = vi.fn();
    const onClose = vi.fn();
    render(
      <AddCardMenuAt
        point={{ x: 40, y: 60 }}
        onAdd={onAdd}
        onClose={onClose}
      />,
    );
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "Step",
      "Choice",
      "Conversation",
      "Ending",
    ]);
    fireEvent.click(items[1]!);

    expect(onAdd.mock.calls).toEqual([["CHOICE"]]);
    expect(onClose).toHaveBeenCalled();
  });

  it("shows nothing until a path is dropped", () => {
    render(<AddCardMenuAt point={null} onAdd={vi.fn()} onClose={vi.fn()} />);
    expect(screen.queryByRole("menuitem")).toBeNull();
  });
});
