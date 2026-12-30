import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorldProvider } from "@/components/quests/test-world";
import { api } from "@/lib/api";
import UnlinkedNamesPage from "./page";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useParams: () => ({ slug: "reach" }),
  useSearchParams: () => new URLSearchParams(),
}));
// Its own test covers the time that searches keep between them.
vi.mock("@/components/references/unlinked/in-turn", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/components/references/unlinked/in-turn")
  >()),
  atOnce: (search: () => Promise<unknown>) => search(),
  inTurn: (_signal: AbortSignal, search: () => Promise<unknown>) => search(),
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
    refused: [],
  });
});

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

/** A world where one text has "Kael" once, with what authors said no to. */
function serveOnePlace(refusal: "place" | "name" | null, isInText = true) {
  let dismissed = refusal;
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (options?.method === "PUT") {
      const body = JSON.parse(options.body as string);
      dismissed = body.dismissed ? (body.name ? "name" : "place") : null;
      return { places: null };
    }
    const refused = isInText && dismissed ? 1 : 0;
    const open = isInText && !dismissed ? 1 : 0;
    if (!path.includes("/places?")) {
      const counts = { places: 1, records: 1, linkable: 1 };
      return {
        named: open ? [{ target: kael, ...counts }] : [],
        shared: [],
        total: open,
        refused: dismissed
          ? [
              {
                target: kael,
                name: "Kael",
                never: dismissed === "name",
                places: refused,
              },
            ]
          : [],
      };
    }
    const listed = path.includes("dismissed=true") ? refused : open;
    const counts = {
      total: listed,
      linkable: open,
      linkableFirsts: open,
      dismissed: refused,
    };
    return {
      places: listed
        ? [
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
                  dismissed,
                },
              ],
              moreCandidates: 0,
            },
          ]
        : [],
      records: listed,
      byRecord: [{ ...forge, ...counts }],
      ...counts,
    };
  });
}

/**
 * A world where "The Forge" has each of these names once. `holdNext` keeps the
 * next save, or the answer to the next search of the world, until it is
 * released. That answer is what the server knew when the search began.
 */
function serveNames(names: Record<string, "open" | "refused">) {
  const world = { ...names };
  const held: { save?: Promise<void>; search?: Promise<void> } = {};
  const record = (name: string) => ({
    ...kael,
    id: name.toLowerCase(),
    slug: name.toLowerCase(),
    name,
  });
  const having = (state: "open" | "refused") =>
    Object.keys(world).filter((name) => world[name] === state);
  const answer = (path: string, options?: RequestInit): unknown => {
    if (options?.method === "PUT") {
      const { place, dismissed } = JSON.parse(options.body as string);
      world[place] = dismissed ? "refused" : "open";
      return { places: null };
    }
    if (!path.includes("/places?")) {
      return {
        named: having("open").map((name) => ({
          target: record(name),
          places: 1,
          records: 1,
          linkable: 1,
        })),
        shared: [],
        total: having("open").length,
        refused: having("refused").map((name) => ({
          target: record(name),
          name,
          never: false,
          places: 1,
        })),
      };
    }
    const query = new URLSearchParams(path.split("?")[1]);
    const name = Object.keys(world).find(
      (each) => record(each).id === query.get("targetId"),
    )!;
    const refused = world[name] === "refused";
    const isListed = refused === (query.get("dismissed") === "true");
    const counts = {
      total: isListed ? 1 : 0,
      linkable: refused ? 0 : 1,
      linkableFirsts: refused ? 0 : 1,
      dismissed: refused ? 1 : 0,
    };
    return {
      ...counts,
      records: counts.total,
      byRecord: [{ ...forge, ...counts }],
      places: isListed
        ? [
            {
              id: name,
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
              words: name,
              after: " slept.",
              sure: true,
              alike: 1,
              candidates: [
                {
                  target: record(name),
                  name,
                  link: `[[${name}]]`,
                  noLink: null,
                  warning: null,
                  dismissed: refused ? "place" : null,
                },
              ],
              moreCandidates: 0,
            },
          ]
        : [],
    };
  };
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (options?.method === "PUT") {
      const { save } = held;
      held.save = undefined;
      await save;
    }
    const answered = answer(path, options);
    if (path.endsWith("/references/unlinked")) {
      const { search } = held;
      held.search = undefined;
      await search;
    }
    return answered;
  });
  return {
    holdNext(what: "save" | "search") {
      let release = () => {};
      held[what] = new Promise<void>((resolve) => (release = resolve));
      return () => release();
    },
  };
}

/** Opens a name and waits until its place can be answered. */
async function open(name: string, answer: string) {
  const row = await screen.findByRole("button", {
    name: new RegExp(`^${name}`),
  });
  fireEvent.click(row);
  const item = row.closest("li")!;
  const button = await within(item).findByRole("button", { name: answer });
  await waitFor(() => expect(button).toBeEnabled());
  return { item, button };
}

/** How often the whole world was searched for each name's places. */
const searchesFor = (name: string) =>
  vi
    .mocked(api)
    .mock.calls.filter(([path]) =>
      path.endsWith(`/places?targetModel=Entity&targetId=${name}`),
    ).length;

const answers = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([, options]) => options?.method === "PUT")
    .map(([, options]) => JSON.parse(options!.body as string));
const searchesOfWorld = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([path]) => path.endsWith("/references/unlinked"));
const leftUnlinked = () =>
  screen.getByRole("heading", { name: "Names left unlinked" }).parentElement!;
const ALL_LINKED = "Every name in your texts that matches a record is linked.";
const NONE_WAITING = "No other names in your texts are waiting for a link.";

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
    expect(screen.queryByText("Names left unlinked")).toBeNull();
  });

  it("lists a refused place when no names are open, and offers it again above once it is taken back", async () => {
    serveOnePlace("place");
    show();
    const row = await screen.findByRole("button", { name: /^Kael/ });
    expect(leftUnlinked()).toContainElement(row);
    expect(row).toHaveTextContent("Kaelfor Kael (Character)1 place refused");
    expect(screen.getByText(NONE_WAITING)).toBeVisible();
    expect(screen.queryByText(ALL_LINKED)).toBeNull();

    fireEvent.click(row);
    expect(await screen.findByText("Kael", { selector: "mark" })).toBeVisible();
    expect(
      vi
        .mocked(api)
        .mock.calls.some(([path]) =>
          path.endsWith(
            "/places?targetModel=Entity&targetId=kael&name=Kael&dismissed=true",
          ),
        ),
    ).toBe(true);
    const again = screen.getByRole("button", { name: "Offer again" });
    await waitFor(() => expect(again).toBeEnabled());
    fireEvent.click(again);

    expect(
      await screen.findByRole("button", { name: /1 place in 1 text/ }),
    ).toBeVisible();
    expect(screen.queryByText("Names left unlinked")).toBeNull();
    expect(screen.getByText('"Kael" is offered again.')).toHaveFocus();
    expect(answers()).toEqual([
      {
        targets: [{ model: "Entity", id: "kael" }],
        place: "place-1",
        dismissed: false,
        shown: {
          target: { model: "Entity", id: "kael" },
          name: "Kael",
          dismissed: true,
          sources: [forge],
        },
      },
    ]);
  });

  it("allows a name again that no text has at present", async () => {
    serveOnePlace("name", false);
    show();
    const row = await screen.findByRole("button", { name: /^Kael/ });
    expect(row).toHaveTextContent("Never suggested");
    fireEvent.click(row);

    fireEvent.click(
      await screen.findByRole("button", {
        name: 'Offer "Kael" again everywhere',
      }),
    );

    expect(await screen.findByText(ALL_LINKED)).toBeVisible();
    expect(screen.queryByText("Names left unlinked")).toBeNull();
    expect(answers()).toEqual([
      {
        targets: [{ model: "Entity", id: "kael" }],
        name: "Kael",
        dismissed: false,
      },
    ]);
  });

  it.each([
    ["Not this one", "This place won't be suggested.", "1 place refused"],
    ['Never "Kael"', `"Kael" won't be suggested anywhere.`, "Never suggested"],
  ])(
    "says where to change %s, and lists it there without another search of the world",
    async (button, said, note) => {
      serveOnePlace(null);
      show();
      fireEvent.click(await screen.findByRole("button", { name: /^Kael/ }));
      const no = await screen.findByRole("button", { name: button });
      await waitFor(() => expect(no).toBeEnabled());

      fireEvent.click(no);

      const link = await screen.findByRole("link", {
        name: "Names left unlinked",
      });
      expect(link).toHaveAttribute(
        "href",
        "/projects/reach/unlinked#left-unlinked",
      );
      expect(link.parentElement).toHaveTextContent(
        `${said} You can change that under Names left unlinked.`,
      );
      expect(
        within(leftUnlinked()).getByRole("button", { name: /^Kael/ }),
      ).toHaveTextContent(note);
      expect(searchesOfWorld()).toHaveLength(1);
    },
  );

  it("searches again only for the open names that a choice taken back is about", async () => {
    serveNames({
      Aldo: "open",
      Bren: "open",
      Cato: "open",
      Dara: "refused",
      Kael: "open",
    });
    show();
    for (const name of ["Aldo", "Bren", "Cato"]) {
      await open(name, "Not this one");
    }
    const kaels = await open("Kael", "Not this one");
    fireEvent.click(kaels.button);
    await within(kaels.item).findByText("This place won't be suggested.", {
      exact: false,
    });
    const refused = within(leftUnlinked());
    fireEvent.click(refused.getByRole("button", { name: /^Kael/ }));
    const again = await refused.findByRole("button", { name: "Offer again" });
    await waitFor(() => expect(again).toBeEnabled());

    fireEvent.click(again);

    await waitFor(() => expect(searchesFor("kael")).toBe(2));
    expect(await screen.findByText('"Kael" is offered again.')).toBeVisible();
    expect(["aldo", "bren", "cato"].map(searchesFor)).toEqual([1, 1, 1]);
    expect(searchesOfWorld()).toHaveLength(2);
  });

  it("searches the world once more for choices taken back while it is searched", async () => {
    const world = serveNames({
      Aldo: "refused",
      Bren: "refused",
      Cato: "refused",
    });
    show();
    const buttons = [];
    for (const name of ["Aldo", "Bren", "Cato"]) {
      buttons.push((await open(name, "Offer again")).button);
    }
    const release = world.holdNext("search");

    for (const [i, name] of ["Aldo", "Bren", "Cato"].entries()) {
      fireEvent.click(buttons[i]!);
      await screen.findByText(new RegExp(`^"${name}" is offered again`));
    }
    await waitFor(() =>
      expect(screen.queryByText("Names left unlinked")).toBeNull(),
    );
    release();

    await waitFor(() =>
      expect(screen.getByRole("status")).not.toHaveTextContent("Searching"),
    );
    for (const name of ["Aldo", "Bren", "Cato"]) {
      expect(
        screen.getByRole("button", { name: new RegExp(`^${name}`) }),
      ).toHaveTextContent("1 place in 1 text");
    }
    expect(searchesOfWorld()).toHaveLength(3);
  });

  it("keeps a name refused during another search of the world among those left unlinked", async () => {
    const world = serveNames({ Aldo: "open", Bren: "refused" });
    show();
    const aldo = await open("Aldo", "Not this one");
    const bren = await open("Bren", "Offer again");
    const saveAldo = world.holdNext("save");
    fireEvent.click(aldo.button);
    const answerSearch = world.holdNext("search");
    fireEvent.click(bren.button);
    await waitFor(() => expect(searchesOfWorld()).toHaveLength(2));

    saveAldo();
    await within(aldo.item).findByText("This place won't be suggested.", {
      exact: false,
    });
    answerSearch();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Bren/ })).toHaveTextContent(
        "1 place in 1 text",
      ),
    );
    expect(
      within(leftUnlinked()).getByRole("button", { name: /^Aldo/ }),
    ).toHaveTextContent("1 place refused");
  });

  it("goes on with another record of a shared name when the chosen one is gone from the world", async () => {
    const guard = (id: string) => ({ ...kael, id, slug: id, name: "Guard" });
    let isDeleted = false;
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (options?.method === "PUT") {
        isDeleted = true;
        return { places: null };
      }
      if (path.includes("/places?")) {
        const none = { linkable: 0, linkableFirsts: 0, dismissed: 0 };
        return { places: [], total: 0, records: 0, byRecord: [], ...none };
      }
      return {
        named: [],
        shared: [
          {
            name: "Guard",
            places: 1,
            records: 1,
            linkable: 0,
            candidates: (isDeleted ? ["b", "c"] : ["a", "b", "c"]).map(guard),
          },
        ],
        total: 1,
        refused: isDeleted
          ? []
          : [{ target: kael, name: "Kael", never: true, places: 0 }],
      };
    });
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Guard/ }));
    await waitFor(() => expect(searchesFor("a&sharedName=Guard")).toBe(1));

    // Any new search of the world finds out that a co-author deleted it.
    fireEvent.click(screen.getByRole("button", { name: /^Kael/ }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: 'Offer "Kael" again everywhere',
      }),
    );

    await waitFor(() => expect(searchesFor("b&sharedName=Guard")).toBe(1));
    expect(
      screen.getByRole("combobox", { name: 'Which record "Guard" means' }),
    ).toHaveTextContent("Guard (Character)");
  });

  it("shows what was refused in a read-only world, without a way to change it", async () => {
    serveOnePlace("name", false);
    show({ readOnly: true });
    fireEvent.click(await screen.findByRole("button", { name: /^Kael/ }));

    expect(
      await screen.findByText(
        "No text has this name without a link at present.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Offer/ })).toBeNull();
  });

  it("tells a player who can use it, and asks the server for nothing", () => {
    show({ role: "PLAYER" });
    expect(
      screen.getByText("Only authors can look for unlinked names."),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("counts nothing beside a name once its last place is linked, and still offers to undo that", async () => {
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
          refused: [],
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
