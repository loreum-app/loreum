import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LinkUnlinkedNamesResult,
  UnlinkedNamePlace,
  UnlinkedNamePlaces,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { UnlinkedPlaceList } from "./place-list";

// Its own test covers the time that searches keep between them.
vi.mock("./in-turn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./in-turn")>()),
  atOnce: (search: () => Promise<unknown>) => search(),
  inTurn: (_signal: AbortSignal, search: () => Promise<unknown>) => search(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));
const readOnly = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useWorldReadOnly: () => readOnly.value,
}));

const kael = {
  model: "Entity" as const,
  id: "kael",
  name: "Kael",
  slug: "kael",
  kind: "CHARACTER" as const,
  itemTypeId: null,
  itemTypeSlug: null,
  itemTypeName: null,
  summary: null,
  imageUrl: null,
  imageCrop: null,
};
const candidate = {
  target: kael,
  name: "Kael",
  link: "[[Kael]]",
  noLink: null,
  warning: null,
  dismissed: null,
};
const place = (over: Partial<UnlinkedNamePlace>): UnlinkedNamePlace => ({
  id: "place-1",
  source: {
    model: "LoreArticle",
    id: "forge",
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
  candidates: [candidate],
  moreCandidates: 0,
  ...over,
});

let answer: UnlinkedNamePlaces;
const answerWith = (
  places: UnlinkedNamePlace[],
  over: Partial<UnlinkedNamePlaces> = {},
) => {
  answer = {
    places,
    total: places.length,
    records: 1,
    linkable: places.length,
    linkableFirsts: 1,
    dismissed: 0,
    byRecord: [
      {
        model: "LoreArticle",
        id: "forge",
        total: places.length,
        linkable: places.length,
        linkableFirsts: 1,
        dismissed: 0,
      },
    ],
    ...over,
  };
};

const forge = { model: "LoreArticle", id: "forge" };
/** The open list, which a change names so its answer can bring it up to date. */
const shown = { target: { model: "Entity", id: "kael" }, dismissed: false };
let linkResult: Partial<LinkUnlinkedNamesResult>[];

const searches = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([, options]) => !options?.method)
    .map(([path]) => path.replace("/projects/reach/references/unlinked", ""));
const WHOLE_WORLD = "/places?targetModel=Entity&targetId=kael";

const sent = (method: string) =>
  vi
    .mocked(api)
    .mock.calls.filter(([, options]) => options?.method === method)
    .map(([path, options]) => [
      path,
      options?.body ? JSON.parse(options.body as string) : undefined,
    ]);

function show() {
  const onChanged = vi.fn();
  render(
    <UnlinkedPlaceList
      projectSlug="reach"
      query={{ target: { model: "Entity", id: "kael", name: "Kael" } }}
      onChanged={onChanged}
    />,
  );
  return onChanged;
}
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  readOnly.value = false;
  linkResult = [];
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path, options) =>
    path.endsWith("/link") && options?.method === "POST"
      ? {
          linked: 1,
          gone: 0,
          remaining: 0,
          left: [],
          changed: [forge],
          historyEntryId: "entry-1",
          ...linkResult.shift(),
        }
      : options?.method === "PUT"
        ? { places: null }
        : answer,
  );
});

describe("Names without a link", () => {
  it("shows a place in its sentence, links it, and offers to undo that", async () => {
    answerWith([place({})]);
    const onChanged = show();
    expect(await screen.findByText("Kael", { selector: "mark" })).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("Then Kael slept.");

    click("Link");

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Linked 1 place.",
    );
    expect(sent("POST")).toEqual([
      [
        "/projects/reach/references/unlinked/link",
        {
          places: [{ id: "place-1", target: { model: "Entity", id: "kael" } }],
          warningsSeen: false,
          shown,
        },
      ],
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
    // Only the record that changed is read again.
    await waitFor(() =>
      expect(searches()).toEqual([
        WHOLE_WORLD,
        `${WHOLE_WORLD}&source=LoreArticle%3Aforge`,
      ]),
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled(),
    );
    click("Undo");
    await waitFor(() =>
      expect(sent("POST").at(-1)).toEqual([
        "/projects/reach/history/entry-1/undo",
        undefined,
      ]),
    );
  });

  it("says why a link could give something away, and keeps that place out of a selection", async () => {
    answerWith(
      [
        place({
          candidates: [
            {
              ...candidate,
              warning: { hidden: "record", readers: ["public", "players"] },
            },
          ],
        }),
      ],
      { linkable: 0 },
    );
    show();

    expect(
      await screen.findByText(
        "Readers of the public wiki and players may be able to read this text, and Kael is hidden from them. A link could give that away.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("checkbox")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.queryByRole("button", { name: /Link all/ })).toBeNull();

    click("Link anyway");
    await waitFor(() =>
      expect(sent("POST")[0]![1]).toMatchObject({ warningsSeen: true }),
    );
  });

  it("links the places that were selected together", async () => {
    answerWith([
      place({}),
      place({ id: "place-2", sure: false }),
      place({ id: "place-3" }),
    ]);
    show();
    await screen.findByText("Less sure");

    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[2]!);
    click("Link 2 selected");

    await waitFor(() =>
      expect(
        sent("POST")[0]![1].places.map(({ id }: { id: string }) => id),
      ).toEqual(["place-1", "place-2"]),
    );
  });

  it("remembers no for one place, and for a name everywhere", async () => {
    answerWith([place({})]);
    show();
    await screen.findByText("Kael", { selector: "mark" });

    click("Not this one");
    await waitFor(() => expect(sent("PUT")).toHaveLength(1));
    await waitFor(() => expect(searches()).toHaveLength(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: 'Never "Kael"' }),
      ).toBeEnabled(),
    );
    click('Never "Kael"');
    await waitFor(() => expect(sent("PUT")).toHaveLength(2));

    const targets = [{ model: "Entity", id: "kael" }];
    const asked = { ...shown, sources: [forge] };
    expect(sent("PUT").map(([, body]) => body)).toEqual([
      { targets, place: "place-1", dismissed: true, shown: asked },
      { targets, name: "Kael", dismissed: true, shown: asked },
    ]);
  });

  it("says which records a no covered when more share the name than are listed", async () => {
    const town = { ...kael, id: "town", kind: "LOCATION" as const };
    answerWith([
      place({
        candidates: [candidate, { ...candidate, target: town }],
        moreCandidates: 3,
      }),
    ]);
    show();
    await screen.findByText("Kael", { selector: "mark" });

    click("Not this one");

    expect(
      await screen.findByText(
        /^The 2 records listed won't be suggested here\./,
      ),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: 'Never "Kael"' }),
      ).toBeEnabled(),
    );
    click('Never "Kael"');
    expect(
      await screen.findByText(
        /^"Kael" won't be suggested for the 2 records listed\./,
      ),
    ).toBeVisible();
  });

  it("says what the text will have, how many places a no covers, and why there is no link", async () => {
    answerWith([
      place({ alike: 3 }),
      place({
        id: "place-2",
        candidates: [
          {
            ...candidate,
            link: null,
            noLink: "hidden",
            warning: { hidden: "name", readers: ["public"] },
          },
        ],
      }),
    ]);
    show();

    expect(await screen.findByText("[[Kael]]")).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Not these 3, which read the same",
      }),
    ).toBeEnabled();
    expect(
      screen.getByText(
        "People who can read this text can't see every name of Kael, and a link would tell them who is meant.",
      ),
    ).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Link" })[1]).toBeDisabled();
  });

  it("links all in steps, shows how far it is, and undoes every step", async () => {
    answerWith([place({})], { total: 30, linkable: 30, linkableFirsts: 25 });
    const left = Array.from({ length: 25 }, (_, i) => ({
      model: "Scene",
      id: `scene-${i}`,
    }));
    linkResult = [
      { linked: 5, remaining: 25, left, historyEntryId: "entry-1" },
      { linked: 20, historyEntryId: "entry-2" },
      { linked: 5, historyEntryId: "entry-3" },
    ];
    show();
    expect(
      await screen.findByRole("button", {
        name: "Link only the first in each text (25)",
      }),
    ).toBeEnabled();

    const working = vi.mocked(api).getMockImplementation()!;
    let goOn = () => {};
    const paused = new Promise<void>((resolve) => (goOn = resolve));
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (String(options?.body).includes("sources")) await paused;
      return working(path, options);
    });

    click("Link all 30");

    expect(await screen.findByText("Linked 5 of 30 places...")).toBeVisible();
    goOn();
    expect(await screen.findByText("Linked 30 places.")).toBeVisible();
    const all = { target: { model: "Entity", id: "kael" } };
    expect(sent("POST").map(([, body]) => body)).toEqual([
      { all, shown },
      { all: { ...all, sources: left.slice(0, 20) }, shown },
      { all: { ...all, sources: left.slice(20) }, shown },
    ]);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled(),
    );
    click("Undo");
    expect(await screen.findByText("The links were taken back.")).toBeVisible();
    expect(
      sent("POST")
        .slice(3)
        .map(([path]) => path),
    ).toEqual([3, 2, 1].map((n) => `/projects/reach/history/entry-${n}/undo`));
  });

  it("keeps the undo of earlier links, and of those before a failure", async () => {
    answerWith([place({}), place({ id: "place-2" })]);
    linkResult = [{ historyEntryId: "entry-1" }];
    show();
    await screen.findAllByText("Kael", { selector: "mark" });
    fireEvent.click(screen.getAllByRole("button", { name: "Link" })[0]!);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled(),
    );
    linkResult = [
      {
        historyEntryId: "entry-2",
        remaining: 1,
        left: [{ model: "Scene", id: "scene" }],
      },
    ];
    const working = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (String(options?.body).includes("sources")) {
        throw new Error("The connection was lost.");
      }
      return working(path, options);
    });

    click(/^Link all/);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't add the links.",
    );
    await waitFor(() => {
      const undos = screen.getAllByRole("button", { name: "Undo" });
      expect(undos).toHaveLength(2);
      for (const undo of undos) expect(undo).toBeEnabled();
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Undo" })[1]!);
    await waitFor(() =>
      expect(sent("POST").at(-1)![0]).toBe(
        "/projects/reach/history/entry-1/undo",
      ),
    );
  });

  it("keeps the old list in view but out of use until a new one is there", async () => {
    answerWith([place({})], { dismissed: 2 });
    show();
    await screen.findByText("Kael", { selector: "mark" });
    vi.mocked(api).mockReturnValue(new Promise(() => {}));

    click("Show 2 places an author said no to");

    expect(await screen.findByText("Searching the texts...")).toBeVisible();
    expect(screen.getByText("Kael", { selector: "mark" })).toBeVisible();
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
    }
  });

  it("searches again after an answer was saved during another search, which may have missed it", async () => {
    answerWith([place({})]);
    const list = (revision: number) => (
      <UnlinkedPlaceList
        projectSlug="reach"
        query={{ target: { model: "Entity", id: "kael", name: "Kael" } }}
        revision={revision}
      />
    );
    const { rerender } = render(list(0));
    await screen.findByText("Kael", { selector: "mark" });
    const working = vi.mocked(api).getMockImplementation()!;
    let save = () => {};
    const saved = new Promise<void>((resolve) => (save = resolve));
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (options?.method === "PUT") await saved;
      return working(path, options);
    });

    click("Not this one");
    rerender(list(1));
    await waitFor(() => expect(searches()).toHaveLength(2));
    answerWith([]);
    save();

    await waitFor(() =>
      expect(screen.queryByText("Kael", { selector: "mark" })).toBeNull(),
    );
    expect(searches()).toEqual([WHOLE_WORLD, WHOLE_WORLD, WHOLE_WORLD]);
  });

  it("searches the world once for 30 places refused and 5 linked, with 40 to go through", async () => {
    const inText = (n: number) => ({
      model: "LoreArticle" as const,
      id: `text-${n}`,
    });
    const one = { total: 1, linkable: 1, linkableFirsts: 1, dismissed: 0 };
    const all = Array.from({ length: 40 }, (_, n) =>
      place({
        id: `place-${n}`,
        source: { ...place({}).source, ...inText(n), title: `Text ${n}` },
      }),
    );
    answerWith(all, {
      records: 40,
      linkableFirsts: 40,
      byRecord: all.map((_, n) => ({ ...inText(n), ...one })),
    });
    const none = { total: 0, linkable: 0, linkableFirsts: 0 };
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (!options?.method) return answer;
      const isLink = path.endsWith("/link");
      const { place: refused, places } = JSON.parse(options.body as string);
      const n = Number((refused ?? places[0].id).split("-")[1]);
      const left = { ...none, dismissed: isLink ? 0 : 1 };
      return {
        linked: 1,
        gone: 0,
        remaining: 0,
        left: [],
        changed: [inText(n)],
        historyEntryId: `entry-${n}`,
        places: {
          ...left,
          places: [],
          records: 0,
          byRecord: [{ ...inText(n), ...left }],
        },
      };
    });
    show();

    for (let n = 0; n < 35; n++) {
      // By text, because looking for roles among 40 places is slow.
      const buttons = await waitFor(() => {
        const found = screen.getAllByText(n < 30 ? "Not this one" : "Link");
        expect(found).toHaveLength(40 - n);
        expect(found[0]).toBeEnabled();
        return found;
      });
      fireEvent.click(buttons[0]!);
    }

    await waitFor(() =>
      expect(screen.getAllByRole("listitem")).toHaveLength(5),
    );
    expect(screen.getByText("Text 35")).toBeVisible();
    expect(screen.getByRole("button", { name: "Link all 5" })).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Show 30 places an author said no to",
      }),
    ).toBeVisible();
    expect(searches()).toEqual([WHOLE_WORLD]);
  }, 20_000);

  it.each([
    ["Not this one", "PUT"],
    ["Link", "POST"],
  ])(
    'sends "%s" again by itself when it came too quickly',
    async (button, method) => {
      answerWith([place({})]);
      show();
      await screen.findByText("Kael", { selector: "mark" });
      const working = vi.mocked(api).getMockImplementation()!;
      let refusals = 0;
      vi.mocked(api).mockImplementation(async (path, options) => {
        if (options?.method === method && !refusals++) {
          answerWith([]);
          throw new ApiError(429, {}, "Too quickly", 0.05);
        }
        return working(path, options);
      });

      click(button);

      await waitFor(() =>
        expect(screen.queryByText("Kael", { selector: "mark" })).toBeNull(),
      );
      expect(screen.queryByRole("alert")).toBeNull();
      const [first, second, ...more] = sent(method);
      expect(second).toEqual(first);
      expect(more).toEqual([]);
    },
  );

  it("shows places without any way to change them in a read-only world", async () => {
    readOnly.value = true;
    answerWith([place({})]);
    show();
    await screen.findByText("Kael", { selector: "mark" });

    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });
});
