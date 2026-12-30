import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorldProvider } from "@/components/quests/test-world";
import { api } from "@/lib/api";
import UnlinkedNamesPage from "./page";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useParams: () => ({ slug: "reach" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api).mockReset().mockResolvedValue({
    named: [],
    shared: [],
    total: 0,
  });
});

const show = (props: Partial<Parameters<typeof WorldProvider>[0]> = {}) =>
  render(
    <WorldProvider {...props}>
      <UnlinkedNamesPage />
    </WorldProvider>,
  );

describe("the Unlinked names page", () => {
  it("searches the world's texts for an author", async () => {
    show();
    expect(
      await screen.findByText(
        "Every name in your texts that matches a record is linked.",
      ),
    ).toBeVisible();
  });

  it("tells a player who can use it, and asks the server for nothing", () => {
    show({ role: "PLAYER" });
    expect(
      screen.getByText("Only authors can look for unlinked names."),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("counts nothing beside a name once its last place is linked, and still offers to undo that", async () => {
    const kael = {
      model: "Entity",
      id: "kael",
      name: "Kael",
      slug: "kael",
      kind: "CHARACTER",
      itemTypeId: null,
      itemTypeSlug: null,
      itemTypeName: null,
      summary: null,
      imageUrl: null,
      imageCrop: null,
    };
    const forge = { model: "LoreArticle", id: "forge" };
    const one = { total: 1, linkable: 1, linkableFirsts: 1, dismissed: 0 };
    const none = { total: 0, linkable: 0, linkableFirsts: 0, dismissed: 0 };
    let isLinked = false;
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.endsWith("/link")) {
        isLinked = true;
        return {
          linked: 1,
          gone: 0,
          remaining: 0,
          left: [],
          changed: [forge],
          historyEntryId: "entry-1",
        };
      }
      if (!path.includes("/places?")) {
        return {
          named: [{ target: kael, places: 1, records: 1 }],
          shared: [],
          total: 1,
        };
      }
      if (isLinked) {
        return { places: [], records: 0, byRecord: [], ...none };
      }
      return {
        places: [
          {
            id: "place-1",
            source: {
              ...forge,
              title: "The Forge",
              slug: "the-forge",
              entityType: null,
              itemTypeSlug: null,
              parent: null,
            },
            field: "content",
            inSection: false,
            before: "Then ",
            words: "Kael",
            after: " slept.",
            sure: true,
            alike: 1,
            candidates: [
              {
                target: kael,
                name: "Kael",
                link: "[[Kael]]",
                noLink: null,
                warning: null,
                dismissed: null,
              },
            ],
            moreCandidates: 0,
          },
        ],
        records: 1,
        byRecord: [{ ...forge, ...one }],
        ...one,
      };
    });
    show();
    const heading = await screen.findByRole("button", { name: /^Kael/ });
    expect(heading).toHaveTextContent("1 place in 1 text");
    fireEvent.click(heading);

    fireEvent.click(await screen.findByRole("button", { name: "Link" }));

    expect(await screen.findByText("Linked 1 place.")).toBeVisible();
    await waitFor(() => expect(heading.textContent).toBe("Kael"));
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  });
});
