import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BreadcrumbLabelsProvider,
  useBreadcrumbLabel,
} from "@/lib/breadcrumb-labels";
import {
  readRecentPlaces,
  recentPlacesKey,
  rememberPlace,
} from "@/lib/search/recent-places";
import { WorkspaceSearch } from "./workspace-search";

const world = vi.hoisted(() => ({
  pathname: "/projects/reach",
  membership: null as unknown,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => world.pathname,
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("@/lib/project-context", () => ({
  useProject: () => ({ project: { id: "p1", slug: "reach", kind: "STORY" } }),
}));
vi.mock("@/lib/members", () => ({ useMembership: () => world.membership }));
vi.mock("@/lib/custom-types-context", () => ({
  useCustomTypes: () => ({ types: [] }),
}));

const ownerPlaces = recentPlacesKey("p1", "user-1", "OWNER");

function Page({ name }: { name?: string }) {
  useBreadcrumbLabel(name);
  return <textarea aria-label="Text" />;
}

const show = (name?: string) =>
  render(
    <BreadcrumbLabelsProvider>
      <WorkspaceSearch />
      <Page name={name} />
    </BreadcrumbLabelsProvider>,
  );

const box = () => screen.queryByRole("combobox", { name: "Search this world" });

beforeEach(() => {
  localStorage.clear();
  world.pathname = "/projects/reach";
  world.membership = null;
});

describe("search in the workspace", () => {
  it.each([
    ["Ctrl+K", { key: "k", ctrlKey: true }],
    ["Command+K", { key: "k", metaKey: true }],
    [
      "Ctrl+K on a Cyrillic keyboard",
      { key: "л", code: "KeyK", ctrlKey: true },
    ],
  ])("opens with %s, also from a text field", (_, press) => {
    show();
    const kept = fireEvent.keyDown(screen.getByLabelText("Text"), press);

    expect(kept).toBe(false);
    expect(box()).toBeInTheDocument();
  });

  it("leaves the shortcut to a text editor that uses it for links", () => {
    show();
    const editor = screen.getByLabelText("Text");
    editor.addEventListener("keydown", (event) => event.preventDefault());
    fireEvent.keyDown(editor, { key: "k", ctrlKey: true });

    expect(box()).toBeNull();
  });

  it("opens from its button", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Search this world" }));
    expect(box()).toBeInTheDocument();
  });

  it("remembers a record's page by the record's name", () => {
    world.pathname = "/projects/reach/lore/tides";
    show("The tides");

    expect(readRecentPlaces(ownerPlaces)).toEqual([
      { href: "/projects/reach/lore/tides", name: "The tides", kind: "Lore" },
    ]);
  });

  it("neither shows nor adds places while an author views the world as a player", () => {
    rememberPlace(ownerPlaces, {
      href: "/projects/reach/lore/traitor",
      name: "The traitor",
      kind: "Lore",
    });
    world.membership = {
      role: "PLAYER",
      viewingAs: { memberId: "m1", name: "Vela" },
    };
    world.pathname = "/projects/reach/lore/tides";
    const before = { ...localStorage };
    show("The tides");
    fireEvent.click(screen.getByRole("button", { name: "Search this world" }));

    expect(screen.queryAllByRole("option")).toEqual([]);
    expect({ ...localStorage }).toEqual(before);
  });
});
