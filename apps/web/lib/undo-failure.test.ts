import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { undoFailureText } from "./undo-failure";

const UNKNOWN = expect.stringContaining("may or may not be undone") as string;

describe("What the history says about an undo that didn't succeed", () => {
  it("gives the API's reason for a refused undo", () => {
    const refused = new ApiError(409, {}, "This change was already undone");

    expect(undoFailureText(refused)).toBe("This change was already undone");
  });

  it("says what was refused where the page doesn't", () => {
    const refused = new ApiError(409, {}, "The map changed since.");

    expect(undoFailureText(refused, "Couldn't undo that change. ")).toBe(
      "Couldn't undo that change. The map changed since.",
    );
    expect(
      undoFailureText(new TypeError("Failed"), "Couldn't undo that change. "),
    ).not.toContain("Couldn't");
  });

  it("doesn't call an undo failed when the connection ended before the answer", () => {
    expect(undoFailureText(new TypeError("Failed to fetch"))).toEqual(UNKNOWN);
  });

  it.each([502, 503, 504, 520, 521, 522, 523, 524])(
    "doesn't call an undo failed, or show the page, when a proxy answers %i",
    (status) => {
      const page = "<html>The server is busy</html>";

      expect(undoFailureText(new ApiError(status, page, page))).toEqual(
        UNKNOWN,
      );
    },
  );

  it("gives the API's reason when it answers 503 itself", () => {
    const busy = new ApiError(503, { message: "Try again" }, "Try again");

    expect(undoFailureText(busy)).toBe("Try again");
  });
});
