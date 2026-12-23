import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { FieldList } from "./field-list";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SCHEMA: FieldDefinition[] = [
  { key: "vow", label: "Vow", type: "entity_ref", entityTypeId: "QUEST" },
];

function renderVow(vow: string, editing = false) {
  render(
    <CustomTypesValueProvider
      value={{
        types: [],
        error: null,
        reload: () => {},
        upsert: () => {},
        remove: () => {},
      }}
    >
      <FieldList
        projectSlug="reach"
        schema={SCHEMA}
        stored={{ vow }}
        editing={editing}
        values={{ vow }}
        onValuesChange={() => {}}
      />
    </CustomTypesValueProvider>,
  );
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation((async (path: string) => {
    if (path !== "/projects/reach/quests") throw new Error(`Asked for ${path}`);
    return [{ id: "q1", name: "The Relay", slug: "the-relay" }];
  }) as typeof api);
});

describe("a field that refers to a quest", () => {
  it("links to the quest", async () => {
    renderVow("q1");

    expect(
      await screen.findByRole("link", { name: "The Relay" }),
    ).toHaveAttribute("href", "/projects/reach/quests/the-relay");
  });

  it("says when the quest was deleted", async () => {
    renderVow("q-gone");

    expect(await screen.findByText("Deleted record")).toBeInTheDocument();
  });

  it("shows no error while quests are turned off", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(404, null, "Not found"));
    renderVow("q1");

    expect(await screen.findByText("Deleted record")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers the world's quests while editing, and no way to create one", async () => {
    renderVow("", true);

    const picker = await screen.findByText("Choose a quest");
    fireEvent.click(picker);

    expect(await screen.findByText("The Relay")).toBeInTheDocument();
    expect(screen.queryByText(/^New /)).not.toBeInTheDocument();
  });
});
