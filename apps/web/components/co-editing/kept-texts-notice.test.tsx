import "fake-indexeddb/auto";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { MemberRole, MyWorldMembership, Project } from "@loreum/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import {
  dealWithCopiesOf,
  forgetCopies,
  keepCopy,
  leftCopies,
  type KeptCopy,
} from "@/lib/co-editing/kept-copies";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import { apiError, stateOf, TIDES } from "@/lib/testing/co-editing-server";
import { KeptTextsNotice, LostTexts, NOTICE_TIMES } from "./kept-texts-notice";

const usualTimes = { ...NOTICE_TIMES };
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
  Object.assign(NOTICE_TIMES, usualTimes);
  await forgetCopies("dana");
  await forgetCopies("ravi");
});

describe("texts that a closed tab left unsaved", () => {
  const show = ({
    userId = "dana",
    role = "AUTHOR",
    ...project
  }: Partial<Project> & { userId?: string; role?: MemberRole } = {}) =>
    render(
      <MembershipProvider
        value={{ role, status: "ACTIVE", viewingAs: null } as MyWorldMembership}
      >
        <ProjectProvider
          value={{
            project: {
              id: TIDES.projectId,
              slug: TIDES.projectSlug,
              readOnlySince: null,
              coEditingEnabled: true,
              ...project,
            } as Project,
            setProject: () => {},
          }}
        >
          <KeptTextsNotice userId={userId} />
        </ProjectProvider>
      </MembershipProvider>,
    );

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

  it("leads to the text under the new address of a renamed world", async () => {
    await keepCopy(copy());
    show({ slug: "saltmere-reach" });

    expect(
      (await screen.findByRole("link", { name: "Open" })).getAttribute("href"),
    ).toBe("/projects/saltmere-reach/lore/tides");
  });

  it("offers the words to copy while texts are not written together, on the text's own page too", async () => {
    path.current = TIDES.href;
    await keepCopy(copy());
    show({ coEditingEnabled: false });

    await screen.findByText(
      "Your last changes to Tides were not saved, and this page can't save them. Copy the words you need.",
    );
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the words" }));
    expect((await words()).value).toBe("Gulls cry.");
  });

  it("offers the words on the page of a text that doesn't open any more, and not while an editor has them", async () => {
    NOTICE_TIMES.ownPageMs = 0;
    path.current = TIDES.href;
    await keepCopy(copy());
    show();

    await screen.findByText(
      "Your last changes to Tides were not saved, and this page can't save them. Copy the words you need.",
    );
    let leave = () => {};
    act(() => {
      leave = dealWithCopiesOf(TIDES);
    });
    await waitFor(() => expect(notice()).toBeNull());
    act(() => leave());
    await waitFor(() => expect(notice()).not.toBeNull());
  });

  it("shows the words once to an author who is now a player, and deletes them from the browser", async () => {
    await keepCopy(copy());
    show({ role: "PLAYER", coEditingEnabled: undefined });

    await screen.findByText(/this page can't save them/);
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show the words" }));

    expect((await words()).value).toBe("Gulls cry.");
    await waitFor(async () => expect(await leftCopies("dana")).toEqual([]));
    expect((await words()).value).toBe("Gulls cry.");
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
    show({ userId: "ravi" });

    await screen.findByText(/Your last changes to Moons/);
    expect(screen.queryByText(/Tides/)).toBeNull();
  });
});

describe("unsaved texts of a world that can't be opened any more", () => {
  it("shows the words on the list of worlds, and deletes them from the browser", async () => {
    vi.mocked(api).mockRejectedValue(apiError(404));
    await keepCopy(copy());
    render(<LostTexts userId="dana" openWorldIds={["another-world"]} />);

    expect((await words()).value).toBe("Gulls cry.");
    await waitFor(async () => expect(await leftCopies("dana")).toEqual([]));
    expect((await words()).value).toBe("Gulls cry.");
  });

  it("keeps the words of a world that was renamed since", async () => {
    vi.mocked(api).mockRejectedValue(apiError(404));
    await keepCopy(copy());
    await keepCopy(
      copy({
        editor: "of-a-lost-world",
        place: { ...TIDES, projectId: "project-2", label: "Moons" },
        at: 2,
      }),
    );
    render(<LostTexts userId="dana" openWorldIds={[TIDES.projectId]} />);

    await screen.findByText(/Your last changes to Moons/);
    expect(screen.queryByText(/Tides/)).toBeNull();
    await waitFor(async () =>
      expect((await leftCopies("dana")).map(({ editor }) => editor)).toEqual([
        "closed-tab",
      ]),
    );
  });

  it("keeps the words while the world can be opened or the API can't be reached", async () => {
    vi.mocked(api)
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await keepCopy(copy());
    await keepCopy(copy({ editor: "another-tab", at: 2 }));
    render(<LostTexts userId="dana" openWorldIds={[]} />);

    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect((await leftCopies("dana")).map(({ editor }) => editor)).toEqual([
      "closed-tab",
      "another-tab",
    ]);
    expect(notice()).toBeNull();
  });
});
