import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type {
  AddReadyMadeTypesResponse,
  ReadyMadeTypeOption,
  ReadyMadeTypesResponse,
} from "@loreum/types";
import { api } from "@/lib/api";
import { AddReadyMadeTypesDialog } from "./add-ready-made-types-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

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
  speciesAsText: { characters: 3, names: ["Tidefolk", "Stoneborn"] },
};

const ADDED: AddReadyMadeTypesResponse = {
  types: [{ key: "species", id: "t1", name: "Species", slug: "species" }],
  linkedCharacters: 3,
  remainingCharacters: 0,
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
  vi.mocked(api).mockImplementation(async (path, options) =>
    path.endsWith("/undo") ? {} : options?.method === "POST" ? ADDED : OFFER,
  );
});

async function open() {
  const onChanged = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <AddReadyMadeTypesDialog
      open
      onOpenChange={onOpenChange}
      projectSlug="reach"
      onChanged={onChanged}
    />,
  );
  await screen.findByRole("checkbox", { name: "Species" });
  return { onChanged, onOpenChange };
}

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
    ["false", false, 'Uses your own type "Spells" and adds its links.'],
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
