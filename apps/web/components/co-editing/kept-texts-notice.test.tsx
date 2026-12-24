import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import {
  forgetCopies,
  keepCopy,
  leftCopies,
  type KeptCopy,
} from "@/lib/co-editing/kept-copies";
import { apiError, stateOf, TIDES } from "@/lib/testing/co-editing-server";
import { KeptTextsNotice, LostTexts } from "./kept-texts-notice";

const path = vi.hoisted(() => ({ current: "/projects/saltmere" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const copy = (changes: Partial<KeptCopy> = {}): KeptCopy => ({
  editor: "closed-tab",
  userId: "dana",
  place: TIDES,
  epoch: "first",
  state: stateOf("Gulls cry."),
  at: 1,
  ...changes,
});
const notice = () => screen.queryByRole("region", { name: "Unsaved texts" });
const words = () =>
  screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Your words" });

beforeEach(() => {
  vi.mocked(api).mockReset();
  path.current = "/projects/saltmere";
});
afterEach(async () => {
  cleanup();
  await forgetCopies("dana");
  await forgetCopies("ravi");
});

describe("texts that a closed tab left unsaved", () => {
  const show = (userId = "dana") =>
    render(<KeptTextsNotice userId={userId} projectId={TIDES.projectId} />);

  it("leads back to the text, and shows its words", async () => {
    await keepCopy(copy());
    show();

    await screen.findByText(
      "Your last changes to Tides are not saved yet. Open the text to save them.",
    );
    expect(
      screen.getByRole("link", { name: "Open" }).getAttribute("href"),
    ).toBe("/projects/saltmere/lore/tides");
    fireEvent.click(screen.getByRole("button", { name: "Show the words" }));
    expect((await words()).value).toBe("Gulls cry.");
  });

  it("deletes the words from the browser when their author dismisses them", async () => {
    await keepCopy(copy());
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the words" }),
    );
    await words();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    await waitFor(() => expect(notice()).toBeNull());
    expect(await leftCopies("dana")).toEqual([]);
  });

  it("says nothing to another account in the same browser", async () => {
    await keepCopy(copy());
    await keepCopy(
      copy({
        editor: "of-ravi",
        userId: "ravi",
        place: { ...TIDES, label: "Moons" },
      }),
    );
    show("ravi");

    await screen.findByText(/Your last changes to Moons/);
    expect(screen.queryByText(/Tides/)).toBeNull();
  });
});

describe("unsaved texts of a world that can't be opened any more", () => {
  it("shows the words on the list of worlds, and deletes them from the browser", async () => {
    vi.mocked(api).mockRejectedValue(apiError(404));
    await keepCopy(copy());
    render(<LostTexts userId="dana" />);

    expect((await words()).value).toBe("Gulls cry.");
    await waitFor(async () => expect(await leftCopies("dana")).toEqual([]));
    expect((await words()).value).toBe("Gulls cry.");
  });

  it("keeps the words while the world can be opened or the API can't be reached", async () => {
    vi.mocked(api)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await keepCopy(copy());
    await keepCopy(copy({ editor: "another-tab", at: 2 }));
    render(<LostTexts userId="dana" />);

    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect((await leftCopies("dana")).map(({ editor }) => editor)).toEqual([
      "closed-tab",
      "another-tab",
    ]);
    expect(notice()).toBeNull();
  });
});
