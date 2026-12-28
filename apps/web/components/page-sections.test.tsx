import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { usePageSections } from "./page-sections";

let pathname = "/entry";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

function showPage(html: string) {
  document.body.innerHTML = `<main id="article">${html}</main>`;
}

describe("usePageSections", () => {
  beforeEach(() => {
    pathname = "/entry";
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("clears the sections of the page before when the next page has no headings", async () => {
    showPage('<h2 id="history">History</h2>');
    const container = document.createElement("div");
    const { result, rerender } = renderHook(() => usePageSections("#article"), {
      container,
    });
    await waitFor(() =>
      expect(result.current.sections).toEqual([
        { id: "history", text: "History", level: 2 },
      ]),
    );

    act(() => {
      showPage("<p>No headings</p>");
      pathname = "/family";
      rerender();
    });

    await waitFor(() => expect(result.current.sections).toEqual([]));
    expect(result.current.activeId).toBeNull();
  });
});
