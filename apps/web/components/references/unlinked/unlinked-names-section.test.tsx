import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { UnlinkedNamesSection } from "./unlinked-names-section";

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
const role = vi.hoisted(() => ({ value: "OWNER" }));
vi.mock("@/lib/members", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/members")>()),
  useMembership: () => ({ role: role.value }),
}));
const readOnly = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useWorldReadOnly: () => readOnly.value,
}));

const section = () =>
  render(
    <UnlinkedNamesSection
      projectSlug="reach"
      target={{ model: "Entity", id: "kael", name: "Kael" }}
      onChanged={() => {}}
    />,
  );

describe("Names without a link on a record's page", () => {
  beforeEach(() => {
    role.value = "OWNER";
    readOnly.value = false;
    vi.mocked(api).mockReset();
    vi.mocked(api).mockResolvedValue({
      places: [],
      total: 12,
      records: 12,
      linkable: 0,
      linkableFirsts: 0,
      dismissed: 0,
      byRecord: [],
    });
  });

  it("searches only when the author asks, both for the record and in its own texts", async () => {
    section();
    expect(api).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Search the texts" }));

    expect(
      await screen.findByText("Mentioned but not linked in 12 texts"),
    ).toBeVisible();
    expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual([
      "/projects/reach/references/unlinked/places?targetModel=Entity&targetId=kael",
      "/projects/reach/references/unlinked/places?source=Entity%3Akael",
    ]);
  });

  it("isn't there in a read-only world, where no link can be added", () => {
    readOnly.value = true;
    const { container } = section();
    expect(container).toBeEmptyDOMElement();
  });

  it("isn't there for a player", () => {
    role.value = "PLAYER";
    const { container } = section();
    expect(container).toBeEmptyDOMElement();
  });
});
