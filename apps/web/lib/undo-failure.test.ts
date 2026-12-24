import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { undoFailureText } from "./undo-failure";

const UNKNOWN = expect.stringContaining("may or may not be undone") as string;

describe("What the history says about an undo that didn't succeed", () => {
  it("gives the API's reason for a refused undo", () => {
    const refused = new ApiError(409, {}, "This change was already undone");

    expect(undoFailureText(refused)).toBe("This change was already undone");
  });

  it("doesn't call an undo failed when the connection ended before the answer", () => {
    expect(undoFailureText(new TypeError("Failed to fetch"))).toEqual(UNKNOWN);
    expect(
      undoFailureText(new ApiError(524, "<html>", "<html>A timeout</html>")),
    ).toEqual(UNKNOWN);
  });
});
