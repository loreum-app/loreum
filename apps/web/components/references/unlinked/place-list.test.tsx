import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UnlinkedNamePlace, UnlinkedNamePlaces } from "@loreum/types";
import { api } from "@/lib/api";
import { UnlinkedPlaceList } from "./place-list";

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
  candidates: [candidate],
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
    dismissed: 0,
    ...over,
  };
};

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
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path, options) =>
    path.endsWith("/link") && options?.method === "POST"
      ? { linked: 1, gone: 0, remaining: 0, historyEntryId: "entry-1" }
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
        },
      ],
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);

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
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: 'Never "Kael"' }),
      ).toBeEnabled(),
    );
    click('Never "Kael"');
    await waitFor(() => expect(sent("PUT")).toHaveLength(2));

    const targets = [{ model: "Entity", id: "kael" }];
    expect(sent("PUT").map(([, body]) => body)).toEqual([
      { targets, place: "place-1", dismissed: true },
      { targets, name: "Kael", dismissed: true },
    ]);
  });

  it("shows places without any way to change them in a read-only world", async () => {
    readOnly.value = true;
    answerWith([place({})]);
    show();
    await screen.findByText("Kael", { selector: "mark" });

    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });
});
