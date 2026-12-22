import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import ComparePage from "./page";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

/** The Loreum cell of a feature's row, as its text or its icon's label. */
function loreumCell(feature: string): string | null {
  const row = screen.getByRole("row", { name: new RegExp(`^${feature}`) });
  const cell = within(row).getAllByRole("cell")[1]!;
  return (
    cell.textContent ||
    cell.querySelector("[aria-label]")?.getAttribute("aria-label") ||
    null
  );
}

describe("Compare page", () => {
  it("lists inviting players and readers as shipped and real-time co-editing as planned", () => {
    render(<ComparePage />);

    expect({
      invite: loreumCell("Invite players and readers"),
      coEditing: loreumCell("Real-time co-editing"),
    }).toEqual({ invite: "Yes", coEditing: "Planned" });
    expect(
      screen.queryByRole("row", { name: /^Collaboration/ }),
    ).not.toBeInTheDocument();
  });
});
