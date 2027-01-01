import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BreadcrumbLabelsProvider,
  useBreadcrumbLabel,
  useBreadcrumbParent,
} from "@/lib/breadcrumb-labels";
import { MembershipProvider } from "@/lib/members";
import type { MyWorldMembership } from "@loreum/types";
import { ProjectBreadcrumbs } from "./project-breadcrumbs";

let pathname = "/projects/saltmere";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => ({}),
}));
vi.mock("@/lib/custom-types-context", () => ({
  useCustomTypes: () => ({ types: [{ slug: "creatures", name: "Beasts" }] }),
}));
let kind = "TABLETOP";
vi.mock("@/lib/project-context", () => ({
  useProject: () => ({ project: { kind } }),
}));

interface PageProps {
  name?: string;
  path?: string;
  parent?: string;
}

function Page({ name, path, parent }: PageProps) {
  useBreadcrumbLabel(name, path);
  useBreadcrumbParent(parent ?? null);
  return null;
}

function show(path: string, ...names: PageProps[]) {
  pathname = path;
  return render(
    <BreadcrumbLabelsProvider>
      <ProjectBreadcrumbs projectName="Saltmere" projectSlug="saltmere" />
      {names.map((props, i) => (
        <Page key={i} {...props} />
      ))}
    </BreadcrumbLabelsProvider>,
  );
}

beforeEach(() => {
  document.title = "Loreum";
  kind = "TABLETOP";
});

describe("the browser title in the workspace", () => {
  it("names the world and Loreum on the world's overview", () => {
    show("/projects/saltmere");
    expect(document.title).toBe("Saltmere · Loreum");
  });

  it("names a type's list by the type's own name", () => {
    show("/projects/saltmere/entities/creatures");
    expect(document.title).toBe("Beasts · Saltmere");
  });

  it("names the setup page for a game or a story", () => {
    const { unmount } = show("/projects/saltmere/setup");
    expect(document.title).toBe("Game setup · Settings · Saltmere");
    unmount();
    kind = "STORY";
    show("/projects/saltmere/setup");
    expect(document.title).toBe("Reader setup · Settings · Saltmere");
  });

  it("leads from a type's fields back to the settings they are part of", () => {
    show("/projects/saltmere/fields/creatures");
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Saltmere", "/projects/saltmere"],
      ["Settings", "/projects/saltmere/settings"],
      ["Custom fields", "/projects/saltmere/fields"],
      ["Beasts", null],
    ]);
  });

  it("leads from the tree of a type back to the type's own page", () => {
    show("/projects/saltmere/relationships/chart", {
      name: "Skill tree",
      parent: "/projects/saltmere/entities/creatures",
    });
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Saltmere", "/projects/saltmere"],
      ["Entities", "/projects/saltmere/entities"],
      ["Beasts", "/projects/saltmere/entities/creatures"],
      ["Skill tree", null],
    ]);
    expect(document.title).toBe("Skill tree · Beasts · Saltmere");
  });

  it("leaves the settings out for a player, who has only the members", () => {
    pathname = "/projects/saltmere/members";
    render(
      <MembershipProvider value={{ role: "PLAYER" } as MyWorldMembership}>
        <ProjectBreadcrumbs projectName="Saltmere" projectSlug="saltmere" />
      </MembershipProvider>,
    );
    expect(document.title).toBe("Members · Saltmere");
  });

  it("names a record, its list, and the world", () => {
    show("/projects/saltmere/entities/creatures/tide-wyrm", {
      name: "Tide-Wyrm of Saltmere",
    });
    expect(document.title).toBe("Tide-Wyrm of Saltmere · Beasts · Saltmere");
  });

  it("lists a conversation directly under the quests", () => {
    show("/projects/saltmere/quests/conversations/the-bell-tolls", {
      name: "The bell tolls",
    });
    expect(document.title).toBe("The bell tolls · Quests · Saltmere");
    // The page itself is the last crumb, without an address.
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Saltmere", "/projects/saltmere"],
      ["Quests", "/projects/saltmere/quests"],
      ["The bell tolls", null],
    ]);
  });

  it("lists a restore of the world directly under the history", () => {
    show("/projects/saltmere/history/restore/cmabc123", { name: "Restore" });
    expect(document.title).toBe("Restore · History · Saltmere");
  });

  it("names a scene and the work it belongs to", () => {
    const work = "/projects/saltmere/storyboard/works/low-water";
    show(
      `${work}/scenes/cmabc123`,
      { name: "The drowned bell" },
      { name: "Low Water", path: work },
    );
    expect(document.title).toBe("The drowned bell · Low Water · Saltmere");
    expect(screen.queryByRole("link", { name: "Scenes" })).toBeNull();
  });

  it("puts the page's name back when Next writes its own title", async () => {
    show("/projects/saltmere/timeline");
    document.head.querySelector("title")?.remove();
    const written = document.createElement("title");
    written.textContent = "Loreum";
    document.head.append(written);
    await waitFor(() => expect(document.title).toBe("Timeline · Saltmere"));
  });
});
