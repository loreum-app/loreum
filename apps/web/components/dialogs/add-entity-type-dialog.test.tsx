import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type {
  AddReadyMadeTypesResponse,
  ReadyMadeTypeOption,
  ReadyMadeTypesResponse,
} from "@loreum/types";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { api, ApiError } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { AddEntityTypeDialog } from "./add-entity-type-dialog";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => router,
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const api = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api,
    send: api,
  };
});

const option = (
  fields: Pick<ReadyMadeTypeOption, "key" | "name"> &
    Partial<ReadyMadeTypeOption>,
): ReadyMadeTypeOption => ({
  description: "",
  icon: "box",
  color: "#059669",
  fields: ["Homeland", "Traits"],
  added: null,
  uses: null,
  ...fields,
});

const OFFER: ReadyMadeTypesResponse = {
  types: [
    option({ key: "species", name: "Species" }),
    option({
      key: "culture",
      name: "Cultures",
      added: { name: "Peoples", slug: "peoples" },
    }),
    option({
      key: "spell",
      name: "Spells and abilities",
      uses: { name: "Spells", slug: "spells" },
    }),
  ],
  speciesAsText: {
    characters: 3,
    names: ["Tidefolk", "Stoneborn"],
    skipped: 0,
  },
};

const ADDED: AddReadyMadeTypesResponse = {
  types: [{ key: "species", id: "t1", name: "Species", slug: "species" }],
  linkedCharacters: 3,
  remainingCharacters: 0,
  skippedCharacters: 0,
  historyEntryId: "entry-1",
};

const writes = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([, options]) => options?.method === "POST")
    .map(([path, options]) => [
      path,
      options?.body ? JSON.parse(options.body as string) : null,
    ]);

beforeEach(() => {
  router.push.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path, options) =>
    path.endsWith("/undo") ? {} : options?.method === "POST" ? ADDED : OFFER,
  );
});

async function open({ hasQuests = true } = {}) {
  const onChanged = vi.fn();
  const onOpenChange = vi.fn();
  const upsert = vi.fn();
  render(
    <CustomTypesValueProvider
      value={{
        types: [],
        error: null,
        reload: onChanged,
        upsert,
        remove: vi.fn(),
      }}
    >
      <AddEntityTypeDialog
        open
        onOpenChange={onOpenChange}
        projectSlug="reach"
        hasQuests={hasQuests}
      />
      <UnsavedChangesDialog />
    </CustomTypesValueProvider>,
  );
  await screen.findByRole("checkbox", { name: "Species" });
  return { onChanged, onOpenChange, upsert };
}

const choose = (name: "Ready-made" | "Your own") =>
  fireEvent.click(screen.getByRole("button", { name }));

const typeName = (value: string) =>
  fireEvent.change(screen.getByLabelText("Name"), { target: { value } });

const addOwn = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add type" }));
  });

it("adds a type of the author's own with everything chosen for it, and opens its page", async () => {
  const created = { id: "t2", name: "Droids", slug: "droids" };
  vi.mocked(api).mockImplementation(async (_path, options) =>
    options?.method === "POST" ? created : OFFER,
  );
  const { onOpenChange, upsert } = await open();

  choose("Your own");
  typeName(" Droids ");
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Thinking machines" },
  });
  fireEvent.change(screen.getByLabelText("Color"), {
    target: { value: "#112233" },
  });
  fireEvent.click(screen.getByRole("switch", { name: "These are characters" }));
  await addOwn();

  expect(writes()).toEqual([
    [
      "/projects/reach/entity-types",
      {
        name: "Droids",
        description: "Thinking machines",
        color: "#112233",
        actsAsCharacter: true,
      },
    ],
  ]);
  expect(upsert).toHaveBeenCalledWith(created);
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(router.push).toHaveBeenCalledWith("/projects/reach/entities/droids");
});

it("shows why the server refused a type, and keeps what was typed", async () => {
  vi.mocked(api).mockImplementation(async (_path, options) => {
    if (options?.method === "POST") {
      throw new ApiError(409, null, "Your world already has this type.");
    }
    return OFFER;
  });
  const { onOpenChange } = await open();
  choose("Your own");
  typeName("Droids");

  await addOwn();

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Your world already has this type.",
  );
  expect(screen.getByLabelText("Name")).toHaveValue("Droids");
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("doesn't offer to make the records characters in a world without quests", async () => {
  await open({ hasQuests: false });
  choose("Your own");
  expect(screen.queryByRole("switch")).toBeNull();
});

it("keeps both choices while switching between them, and asks before closing loses them", async () => {
  const { onOpenChange } = await open();
  fireEvent.click(screen.getByRole("checkbox", { name: "Species" }));
  choose("Your own");
  typeName("Droids");
  choose("Ready-made");

  expect(screen.getByRole("checkbox", { name: "Species" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  choose("Your own");
  expect(screen.getByLabelText("Name")).toHaveValue("Droids");

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
});

it("says which types the world has and which of the author's own it uses", async () => {
  await open();
  expect(
    screen
      .getAllByRole("checkbox")
      .map((box) => [
        box.getAttribute("aria-checked"),
        box.getAttribute("aria-disabled") === "true",
        document.getElementById(box.getAttribute("aria-describedby")!)
          ?.textContent,
      ]),
  ).toEqual([
    ["false", false, "Fields: Homeland, Traits."],
    ["true", true, 'Already in your world as "Peoples".'],
    ["false", false, 'Uses your "Spells" type and links it to the others.'],
  ]);
});

it("offers to link the written species once Species is chosen, and undoes it all", async () => {
  const { onChanged, onOpenChange } = await open();
  const linking = {
    name: "Make species from what is written on 3 characters",
  };
  expect(screen.queryByRole("checkbox", linking)).toBeNull();

  fireEvent.click(screen.getByRole("checkbox", { name: "Species" }));
  fireEvent.click(screen.getByRole("checkbox", linking));
  fireEvent.click(screen.getByRole("button", { name: "Add" }));

  await screen.findByText(/3 characters now link to a species/);
  expect(onChanged).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(onChanged).toHaveBeenCalledTimes(2);
  expect(writes()).toEqual([
    [
      "/projects/reach/ready-made-types",
      { types: ["species"], linkSpecies: true },
    ],
    ["/projects/reach/history/entry-1/undo", null],
  ]);
});

it("links the rest in further requests and undoes them newest first", async () => {
  const answers: AddReadyMadeTypesResponse[] = [
    { ...ADDED, linkedCharacters: 200, remainingCharacters: 230 },
    {
      ...ADDED,
      types: [],
      linkedCharacters: 200,
      remainingCharacters: 30,
      historyEntryId: "entry-2",
    },
    {
      ...ADDED,
      types: [],
      linkedCharacters: 30,
      remainingCharacters: 0,
      skippedCharacters: 2,
      historyEntryId: "entry-3",
    },
  ];
  vi.mocked(api).mockImplementation(async (path, options) =>
    path.endsWith("/undo")
      ? {}
      : options?.method === "POST"
        ? answers.shift()
        : OFFER,
  );
  const { onOpenChange } = await open();
  fireEvent.click(screen.getByRole("checkbox", { name: "Species" }));
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Make species from what is written/ }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Link the next 200" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Link the next 30" }),
  );

  await screen.findByText(
    /430 characters now link to a species\. 2 characters keep their species as text/,
  );
  expect(screen.queryByRole("button", { name: /Link the next/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

  const path = "/projects/reach/ready-made-types";
  expect(writes()).toEqual([
    [path, { types: ["species"], linkSpecies: true }],
    [path, { types: [], linkSpecies: true }],
    [path, { types: [], linkSpecies: true }],
    ["/projects/reach/history/entry-3/undo", null],
    ["/projects/reach/history/entry-2/undo", null],
    ["/projects/reach/history/entry-1/undo", null],
  ]);
});

it("says how many characters keep a species that can't become a record", async () => {
  vi.mocked(api).mockResolvedValue({
    ...OFFER,
    speciesAsText: { characters: 0, names: [], skipped: 1 },
  });
  await open();
  fireEvent.click(screen.getByRole("checkbox", { name: "Species" }));
  expect(
    screen.getByText(/^1 character keeps its species as text/),
  ).toBeInTheDocument();
});
