import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  GalaxyPayload,
  GalaxyRelationship,
  Relationship,
} from "@loreum/types";
import type { GalaxySceneProps } from "@/components/galaxy/scene/galaxy-scene";
import { api, ApiError } from "@/lib/api";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { readableText } from "@/components/galaxy/test-helpers";
import RelationshipsPage from "./page";

vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "p" }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/projects/p/relationships",
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

vi.mock("@/lib/galaxy/webgl", () => ({ detectWebGL: () => true }));

// The real scene needs WebGL, which jsdom lacks. The stub shows the focus and
// the relationships it was given, and picks entities as the scene would.
vi.mock("@/components/galaxy/scene/galaxy-scene", () => ({
  GalaxyScene: (props: GalaxySceneProps) => (
    <div
      data-testid="galaxy-scene"
      data-focus={props.focusId ?? ""}
      data-relationships={props.model.payload.relationships
        .map((rel) => rel.id)
        .join(" ")}
    >
      <button type="button" onClick={() => props.onPick("rebels")}>
        Pick Rebel Alliance
      </button>
    </div>
  ),
}));

// jsdom has no 2D canvas, so the legend's icons are stand-ins.
vi.mock("@/components/galaxy/scene/node-art", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/components/galaxy/scene/node-art")
  >()),
  drawNode: () => ({ toDataURL: () => "data:image/png;base64,aWNvbg==" }),
}));

// The dialogs have their own tests; here they record what the page passes.
type DialogProps = Record<string, unknown> & {
  open: boolean;
  onCreated?: (rel: Relationship) => void;
};
const dialogs = vi.hoisted(() => ({
  create: null as DialogProps | null,
  edit: null as DialogProps | null,
}));
vi.mock("@/components/dialogs/create-relationship-dialog", () => ({
  CreateRelationshipDialog: (props: DialogProps) => {
    dialogs.create = props;
    return null;
  },
}));
vi.mock("@/components/edit-relationship-dialog", () => ({
  EditRelationshipDialog: (props: DialogProps) => {
    dialogs.edit = props;
    return null;
  },
}));
const createDialogProps = () => dialogs.create;
const editDialogProps = () => dialogs.edit;

/** The workspace list's form of a galaxy relationship. */
function asRelationship(
  payload: GalaxyPayload,
  rel: GalaxyRelationship,
): Relationship {
  const side = (id: string) => {
    const entity = payload.entities.find((e) => e.id === id);
    if (!entity) throw new Error(`No entity ${id} in the fixture`);
    return {
      id: entity.id,
      name: entity.name,
      slug: entity.slug,
      type: entity.type,
    };
  };
  return {
    ...rel,
    projectId: "project-1",
    metadata: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    sourceEntity: side(rel.sourceEntityId),
    targetEntity: side(rel.targetEntityId),
  };
}

function world(payload: GalaxyPayload) {
  return {
    payload,
    list: payload.relationships.map((rel) => asRelationship(payload, rel)),
  };
}

/**
 * Answers the page's requests from the worlds given, one per load; the last
 * world answers every later load. DELETE requests succeed.
 */
function serve(...worlds: ReturnType<typeof world>[]) {
  let galaxyLoads = 0;
  let listLoads = 0;
  const forLoad = (load: number) => {
    const answer = worlds[Math.min(load, worlds.length - 1)];
    if (!answer) throw new Error("serve() needs at least one world");
    return answer;
  };
  vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return Promise.resolve(undefined);
    if (url === "/projects/p/galaxy") {
      const next = forLoad(galaxyLoads);
      galaxyLoads += 1;
      return Promise.resolve(next.payload);
    }
    if (url === "/projects/p/relationships") {
      const next = forLoad(listLoads);
      listLoads += 1;
      return Promise.resolve(next.list);
    }
    return Promise.reject(new Error(`Unexpected request ${url}`));
  }) as typeof api);
}

const starWars = world(galaxyFixture());

function listed(source: ReturnType<typeof world>, id: string): Relationship {
  const rel = source.list.find((candidate) => candidate.id === id);
  if (!rel) throw new Error(`No relationship ${id} in the world`);
  return rel;
}

function requests(url: string) {
  return vi
    .mocked(api)
    .mock.calls.filter(([called, init]) => called === url && !init?.method);
}

const scene = () => screen.findByTestId("galaxy-scene");
// Base UI hides the slider thumb until it can measure the track, which jsdom
// never lays out, so the slider is found by its label.
const slider = () => screen.getByLabelText("Story year");

// The map's interface is a dynamic chunk. Loading it once up front keeps
// the first test's wait from including the cold import.
beforeAll(async () => {
  await import("@/components/galaxy/galaxy-stage");
});

beforeEach(() => {
  vi.mocked(api).mockReset();
  dialogs.create = null;
  dialogs.edit = null;
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  // jsdom has no font loading; the theme's fonts count as loaded at once.
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(() => Promise.resolve([])) },
  });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/projects/p/relationships");
});

async function openConnectionMenu(title: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Actions for ${title}` }),
  );
}

describe("RelationshipsPage", () => {
  it("opens on the map and switches to the list", async () => {
    serve(starWars);
    render(<RelationshipsPage />);
    await scene();
    expect(
      screen.queryByRole("list", { name: "Relationships" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "List" }));

    const list = screen.getByRole("list", { name: "Relationships" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => readableText(item)),
    ).toEqual([
      "Anakin Skywalker Father of / Son of Luke Skywalker from Birth of the twins",
      "Anakin Skywalker Father of / Daughter of Leia Organa from Birth of the twins",
      "Luke Skywalker Twin of / Twin of Leia Organa from Birth of the twins",
      "Leia Organa Leader of / Led by Rebel Alliance from 2 BBY to 4 ABY",
      "Luke Skywalker Confronted / Confronted by Anakin Skywalker from 3 ABY to 4 ABY",
      "Anakin Skywalker Married to / Married to Padmé Amidala from 22 BBY to 19 BBY",
      "Luke Skywalker Raised on Tatooine until 0 BBY Add the other side's label",
    ]);
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
    expect(window.location.search).toBe("?view=list");
  });

  it("opens on the list when the address asks for it", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?view=list",
    );
    serve(starWars);
    render(<RelationshipsPage />);

    expect(
      await screen.findByRole("list", { name: "Relationships" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("opens the create dialog with both entities filled after a connect pick", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    serve(starWars);
    render(<RelationshipsPage />);
    await scene();

    fireEvent.keyDown(document.body, { key: "c" });
    fireEvent.click(
      screen.getByRole("button", { name: "Pick Rebel Alliance" }),
    );

    expect(createDialogProps()).toMatchObject({
      open: true,
      initialSourceSlug: "luke",
      initialTargetSlug: "rebels",
    });
  });

  it("opens the create dialog with the focused entity as the source from Add relationship", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    serve(starWars);
    render(<RelationshipsPage />);
    await scene();

    fireEvent.click(screen.getByRole("button", { name: "Add relationship" }));

    expect(createDialogProps()).toMatchObject({
      open: true,
      initialSourceSlug: "luke",
      initialTargetSlug: undefined,
    });
  });

  it("opens the edit dialog on the relationship chosen from the map", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    serve(starWars);
    render(<RelationshipsPage />);
    await scene();

    await openConnectionMenu("Son of Anakin Skywalker");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit relationship" }),
    );

    expect(editDialogProps()).toMatchObject({
      open: true,
      relationship: listed(starWars, "r1"),
    });
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/projects/p/galaxy"],
      ["/projects/p/relationships"],
    ]);
  });

  it("loads a relationship the list doesn't have yet and opens the edit dialog on it", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    // An MCP write landed between the two requests: the map has r1 and the
    // list doesn't.
    const r1 = listed(starWars, "r1");
    vi.mocked(api).mockImplementation(((url: string) => {
      if (url === "/projects/p/galaxy") {
        return Promise.resolve(starWars.payload);
      }
      if (url === "/projects/p/relationships") {
        return Promise.resolve(starWars.list.filter((rel) => rel.id !== "r1"));
      }
      if (url === "/projects/p/relationships/r1") return Promise.resolve(r1);
      return Promise.reject(new Error(`Unexpected request ${url}`));
    }) as typeof api);
    render(<RelationshipsPage />);
    await scene();

    await openConnectionMenu("Son of Anakin Skywalker");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit relationship" }),
    );

    await waitFor(() =>
      expect(editDialogProps()).toMatchObject({ open: true, relationship: r1 }),
    );
  });

  it("returns to the map when the reader goes Back from the list", async () => {
    serve(starWars);
    render(<RelationshipsPage />);
    await scene();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();

    // Back to the entry before the switch, which had no view in it.
    window.history.replaceState(null, "", "/projects/p/relationships");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(await scene()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Map" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows an error with Retry when the map can't load, and no empty world", async () => {
    let failing = true;
    vi.mocked(api).mockImplementation(((url: string) => {
      if (failing) return Promise.reject(new Error("The server is down"));
      return Promise.resolve(
        url === "/projects/p/galaxy" ? starWars.payload : starWars.list,
      );
    }) as typeof api);
    render(<RelationshipsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The relationships couldn't load. The server is down",
    );
    expect(screen.queryByText("No relationships yet")).not.toBeInTheDocument();
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();

    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await scene()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("deletes after confirmation and reloads the map without moving the slider", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke&year=-19",
    );
    const withoutR1 = world(
      galaxyFixture({
        relationships: galaxyFixture().relationships.filter(
          (rel) => rel.id !== "r1",
        ),
      }),
    );
    serve(starWars, withoutR1);
    render(<RelationshipsPage />);
    await scene();

    await openConnectionMenu("Son of Anakin Skywalker");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete relationship" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(api).not.toHaveBeenCalledWith("/projects/p/relationships/r1", {
      method: "DELETE",
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete relationship" }),
      );
    });

    expect(api).toHaveBeenCalledWith("/projects/p/relationships/r1", {
      method: "DELETE",
    });
    expect(requests("/projects/p/galaxy")).toHaveLength(2);
    expect(requests("/projects/p/relationships")).toHaveLength(2);
    expect(await scene()).toHaveAttribute(
      "data-relationships",
      "r2 r3 r4 r5 r6 r7",
    );
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );
    expect(slider()).toHaveAttribute("aria-valuenow", "-19");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says a delete from the map can be undone from History", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    serve(starWars);
    render(<RelationshipsPage />);
    await scene();

    await openConnectionMenu("Son of Anakin Skywalker");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete relationship" }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Both entities stay; only the connection between them is removed. You can undo the delete from History.",
    );
    expect(dialog).not.toHaveTextContent("cannot be undone");
  });

  it("reloads the map after a create so the new relationship appears without a page reload", async () => {
    const raisedOn = starWars.payload.relationships.find(
      (rel) => rel.id === "r7",
    );
    if (!raisedOn) throw new Error("The fixture has no r7");
    const visited: GalaxyRelationship = {
      ...raisedOn,
      id: "r8",
      sourceEntityId: "leia",
      targetEntityId: "tatooine",
      label: "Visited",
    };
    const withR8 = world(
      galaxyFixture({
        relationships: [visited, ...galaxyFixture().relationships],
      }),
    );
    serve(starWars, withR8);
    render(<RelationshipsPage />);
    await scene();

    fireEvent.click(screen.getByRole("button", { name: "New relationship" }));
    expect(createDialogProps()).toMatchObject({ open: true });
    await act(async () => {
      createDialogProps()?.onCreated?.(listed(withR8, "r8"));
    });

    expect(createDialogProps()).toMatchObject({ open: false });
    expect(requests("/projects/p/galaxy")).toHaveLength(2);
    expect(requests("/projects/p/relationships")).toHaveLength(2);
    expect(await scene()).toHaveAttribute(
      "data-relationships",
      "r8 r1 r2 r3 r4 r5 r6 r7",
    );
  });

  it("keeps the map and offers Retry when the reload after a change fails", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke&year=-19",
    );
    const withoutR1 = world(
      galaxyFixture({
        relationships: galaxyFixture().relationships.filter(
          (rel) => rel.id !== "r1",
        ),
      }),
    );
    let reloadFails = false;
    let loads = 0;
    vi.mocked(api).mockImplementation(((url: string) => {
      if (url === "/projects/p/galaxy") loads += 1;
      if (reloadFails) return Promise.reject(new Error("The server is down"));
      const answer = loads > 1 ? withoutR1 : starWars;
      return Promise.resolve(
        url === "/projects/p/galaxy" ? answer.payload : answer.list,
      );
    }) as typeof api);
    render(<RelationshipsPage />);
    await scene();

    // A change is saved, and the reload that follows fails.
    fireEvent.click(screen.getByRole("button", { name: "New relationship" }));
    reloadFails = true;
    await act(async () => {
      createDialogProps()?.onCreated?.(listed(starWars, "r2"));
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The relationships couldn't reload. The server is down",
    );
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-relationships",
      "r1 r2 r3 r4 r5 r6 r7",
    );
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );
    expect(slider()).toHaveAttribute("aria-valuenow", "-19");

    reloadFails = false;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-relationships",
      "r2 r3 r4 r5 r6 r7",
    );
    expect(slider()).toHaveAttribute("aria-valuenow", "-19");
  });

  it("shows the newest world when two reloads finish out of order", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke&year=-19",
    );
    const withoutR1 = world(
      galaxyFixture({
        relationships: galaxyFixture().relationships.filter(
          (rel) => rel.id !== "r1",
        ),
      }),
    );
    const withoutR1R2 = world(
      galaxyFixture({
        relationships: galaxyFixture().relationships.filter(
          (rel) => rel.id !== "r1" && rel.id !== "r2",
        ),
      }),
    );
    // The first load answers at once; each reload waits until a test releases it.
    const pending: (() => void)[] = [];
    let loads = 0;
    vi.mocked(api).mockImplementation(((url: string) => {
      const load = url === "/projects/p/galaxy" ? ++loads : loads;
      const answer = [starWars, withoutR1, withoutR1R2][load - 1] ?? starWars;
      const body = url === "/projects/p/galaxy" ? answer.payload : answer.list;
      if (load === 1) return Promise.resolve(body);
      return new Promise<unknown>((resolve) => {
        pending.push(() => resolve(body));
      });
    }) as typeof api);
    render(<RelationshipsPage />);
    await scene();

    fireEvent.click(screen.getByRole("button", { name: "New relationship" }));
    // Two changes saved in quick succession start two reloads.
    act(() => {
      createDialogProps()?.onCreated?.(listed(starWars, "r2"));
      createDialogProps()?.onCreated?.(listed(starWars, "r3"));
    });
    expect(pending).toHaveLength(4);

    // The newer reload (both of its requests) finishes first...
    await act(async () => {
      pending[2]?.();
      pending[3]?.();
    });
    // ...then the older one, which must not replace it.
    await act(async () => {
      pending[0]?.();
      pending[1]?.();
    });

    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-relationships",
      "r3 r4 r5 r6 r7",
    );
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-focus",
      "luke",
    );
    expect(slider()).toHaveAttribute("aria-valuenow", "-19");
  });

  it("keeps the delete confirmation open until a newer reload has finished", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    const withoutR1 = world(
      galaxyFixture({
        relationships: galaxyFixture().relationships.filter(
          (rel) => rel.id !== "r1",
        ),
      }),
    );
    const pending: (() => void)[] = [];
    let loads = 0;
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return Promise.resolve(undefined);
      const load = url === "/projects/p/galaxy" ? ++loads : loads;
      const answer = load === 1 ? starWars : withoutR1;
      const body = url === "/projects/p/galaxy" ? answer.payload : answer.list;
      if (load === 1) return Promise.resolve(body);
      return new Promise<unknown>((resolve) => {
        pending.push(() => resolve(body));
      });
    }) as typeof api);
    render(<RelationshipsPage />);
    await scene();

    await openConnectionMenu("Son of Anakin Skywalker");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete relationship" }),
    );
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete relationship" }),
      );
    });
    // Another change saved meanwhile starts a newer reload.
    act(() => {
      createDialogProps()?.onCreated?.(listed(starWars, "r2"));
    });
    expect(pending).toHaveLength(4);

    // The delete's own reload finishes, but the newer one is still loading.
    await act(async () => {
      pending[0]?.();
      pending[1]?.();
    });
    expect(screen.getByRole("dialog")).toHaveTextContent("Deleting...");

    await act(async () => {
      pending[2]?.();
      pending[3]?.();
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-relationships",
      "r2 r3 r4 r5 r6 r7",
    );
  });

  it("drops a connection that was already deleted elsewhere and shows the error", async () => {
    window.history.replaceState(
      null,
      "",
      "/projects/p/relationships?focus=luke",
    );
    const withoutR1 = world(
      galaxyFixture({
        relationships: galaxyFixture().relationships.filter(
          (rel) => rel.id !== "r1",
        ),
      }),
    );
    serve(starWars, withoutR1);
    const answer = vi.mocked(api).getMockImplementation();
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? Promise.reject(new ApiError(404, null, "Relationship not found"))
        : answer?.(url, init)) as typeof api);
    render(<RelationshipsPage />);
    await scene();

    await openConnectionMenu("Son of Anakin Skywalker");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete relationship" }),
    );
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete relationship" }),
      );
    });

    expect(
      within(screen.getByRole("dialog")).getByRole("alert"),
    ).toHaveTextContent("Relationship not found");
    expect(screen.getByTestId("galaxy-scene")).toHaveAttribute(
      "data-relationships",
      "r2 r3 r4 r5 r6 r7",
    );
  });

  it("shows a failed reload in a world with no entities", async () => {
    let reloadFails = false;
    const empty = world(galaxyFixture({ entities: [], relationships: [] }));
    vi.mocked(api).mockImplementation(((url: string) =>
      reloadFails
        ? Promise.reject(new Error("The server is down"))
        : Promise.resolve(
            url === "/projects/p/galaxy" ? empty.payload : empty.list,
          )) as typeof api);
    render(<RelationshipsPage />);
    await screen.findByText("No relationships yet");

    fireEvent.click(screen.getByRole("button", { name: "New relationship" }));
    reloadFails = true;
    await act(async () => {
      createDialogProps()?.onCreated?.(listed(starWars, "r1"));
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The relationships couldn't reload. The server is down",
    );
    expect(screen.getByText("No relationships yet")).toBeInTheDocument();
  });

  it("shows the empty state with New relationship when the world has no entities", async () => {
    serve(world(galaxyFixture({ entities: [], relationships: [] })));
    render(<RelationshipsPage />);

    expect(await screen.findByText("No relationships yet")).toBeInTheDocument();
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New relationship" }));
    expect(createDialogProps()).toMatchObject({
      open: true,
      initialSourceSlug: undefined,
      initialTargetSlug: undefined,
    });
  });
});
