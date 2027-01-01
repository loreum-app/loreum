import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEntityHighlight } from "./use-entity-highlight";

function Rows({
  ids,
  dispatch,
}: {
  ids: string[];
  dispatch: (action: unknown) => void;
}) {
  const highlight = useEntityHighlight(dispatch, new Set(ids));
  return ids.map((id) => (
    <button key={id} type="button" {...highlight(id)}>
      {id}
    </button>
  ));
}

function renderRows() {
  const dispatch = vi.fn();
  const { rerender, unmount } = render(
    <Rows ids={["luke", "leia"]} dispatch={dispatch} />,
  );
  return {
    /** The entity highlighted by each change so far, null for none. */
    highlights: () =>
      dispatch.mock.calls.map(([action]) => {
        expect(action.type).toBe("hover");
        return action.id;
      }),
    showOnly: (...ids: string[]) =>
      rerender(<Rows ids={ids} dispatch={dispatch} />),
    unmount,
  };
}

/** jsdom doesn't tell a keyboard's focus from a click's, so the test says which it is. */
function focusComesFrom(source: "keyboard" | "mouse") {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    if (selector === ":focus-visible") return source === "keyboard";
    return matches.call(this, selector);
  });
}

const row = (id: string) => screen.getByRole("button", { name: id });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useEntityHighlight", () => {
  it("highlights the row the keyboard is on, and none once it leaves", () => {
    focusComesFrom("keyboard");
    const rows = renderRows();
    fireEvent.focus(row("luke"));
    fireEvent.blur(row("luke"));
    fireEvent.focus(row("leia"));
    expect(rows.highlights()).toEqual(["luke", null, "leia"]);
  });

  it("highlights nothing for the focus a click leaves on a row", () => {
    focusComesFrom("mouse");
    const rows = renderRows();
    fireEvent.focus(row("luke"));
    fireEvent.blur(row("luke"));
    expect(rows.highlights()).toEqual([]);
  });

  it("highlights the row under the mouse but not one a finger touches", () => {
    const rows = renderRows();
    fireEvent.pointerEnter(row("luke"), { pointerType: "touch" });
    fireEvent.pointerLeave(row("luke"), { pointerType: "touch" });
    expect(rows.highlights()).toEqual([]);
    fireEvent.pointerEnter(row("luke"), { pointerType: "mouse" });
    fireEvent.pointerLeave(row("luke"), { pointerType: "mouse" });
    expect(rows.highlights()).toEqual(["luke", null]);
  });

  it("clears the highlight when its row goes away, and keeps it when another does", () => {
    const rows = renderRows();
    fireEvent.pointerEnter(row("luke"), { pointerType: "mouse" });
    rows.showOnly("luke");
    expect(rows.highlights()).toEqual(["luke"]);
    rows.showOnly("leia");
    expect(rows.highlights()).toEqual(["luke", null]);
  });

  it("clears the highlight when the panel closes", () => {
    const rows = renderRows();
    fireEvent.pointerEnter(row("luke"), { pointerType: "mouse" });
    rows.unmount();
    expect(rows.highlights()).toEqual(["luke", null]);
  });
});
