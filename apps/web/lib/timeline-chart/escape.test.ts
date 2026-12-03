import { describe, expect, it } from "vitest";
import { escapeAction } from "./escape";

describe("escapeAction", () => {
  it("cancels a drag before anything else", () => {
    expect(
      escapeAction({ dragging: true, cardOpen: true, fullWindow: true }),
    ).toBe("cancel-drag");
  });

  it("closes the event card before leaving full window", () => {
    expect(
      escapeAction({ dragging: false, cardOpen: true, fullWindow: true }),
    ).toBe("close-card");
  });

  it("leaves full window once no card is open", () => {
    expect(
      escapeAction({ dragging: false, cardOpen: false, fullWindow: true }),
    ).toBe("exit-full-window");
  });

  it("leaves the key to the page when there is nothing to undo", () => {
    expect(
      escapeAction({ dragging: false, cardOpen: false, fullWindow: false }),
    ).toBeNull();
  });
});
