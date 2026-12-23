import { describe, expect, it } from "vitest";
import {
  NOTHING_SELECTED,
  openPath,
  selectCards,
  toggleCards,
  type Selection,
} from "./selection";

const path = { nodeId: "airlock", key: "cut" };

describe("selecting on the flowchart", () => {
  it("keeps the open path when its card is selected again", () => {
    const opened = openPath(path);
    expect(selectCards(opened, ["airlock"])).toBe(opened);
  });

  it("closes the open path when another card joins the selection", () => {
    expect(
      toggleCards(openPath(path), [{ id: "board", selected: true }]),
    ).toEqual({ kind: "cards", ids: ["airlock", "board"], openPath: null });
  });

  it("keeps a selected line when the flowchart unselects its cards", () => {
    const line: Selection = { kind: "path", path };
    expect(toggleCards(line, [{ id: "airlock", selected: false }])).toBe(line);
  });

  it("keeps the quest's details open when no card is selected", () => {
    const details: Selection = { kind: "details" };
    expect(selectCards(details, [])).toBe(details);
  });

  it("selects nothing once the last card is unselected", () => {
    expect(
      toggleCards(selectCards(NOTHING_SELECTED, ["airlock"]), [
        { id: "airlock", selected: false },
      ]),
    ).toEqual({ kind: "none" });
  });
});
