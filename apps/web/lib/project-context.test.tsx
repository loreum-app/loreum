import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MyWorldMembership, Project } from "@loreum/types";
import { MembershipProvider } from "./membership-context";
import {
  EditableWhen,
  ProjectProvider,
  useCanAuthor,
  useCanEditCharacter,
  useIsAuthor,
  useProject,
  useWorldReadOnly,
} from "./project-context";

const project: Project = {
  id: "p1",
  name: "Ember Coast",
  slug: "ember-coast",
  description: null,
  visibility: "PRIVATE",
  ownerId: "u1",
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-09-16T00:00:00.000Z",
  updatedAt: "2026-09-16T00:00:00.000Z",
};

describe("useProject", () => {
  it("returns the project and setter provided by the surrounding layout", () => {
    const setProject = vi.fn();
    const { result } = renderHook(() => useProject(), {
      wrapper: ({ children }) => (
        <ProjectProvider value={{ project, setProject }}>
          {children}
        </ProjectProvider>
      ),
    });

    expect(result.current.project).toBe(project);
    expect(result.current.setProject).toBe(setProject);
  });

  it("throws a descriptive error when used outside a project layout", () => {
    expect(() => renderHook(() => useProject())).toThrow(
      "useProject must be used within a project layout",
    );
  });
});

function member(overrides: Partial<MyWorldMembership> = {}): MyWorldMembership {
  return {
    world: {
      slug: "ember-coast",
      name: "Ember Coast",
      description: null,
      kind: "TABLETOP",
      theme: "loreum",
      ownerName: "Dana",
    },
    role: "PLAYER",
    isAdmin: false,
    status: "ACTIVE",
    characters: [{ id: "kael", slug: "kael", name: "Kael" }],
    viewingAs: null,
    abilities: { comment: true, partyNotes: true, connectAi: false },
    ...overrides,
  };
}

function inWorld<T>(
  hook: () => T,
  membership: MyWorldMembership | null,
  editable?: boolean,
): T {
  const { result } = renderHook(hook, {
    wrapper: ({ children }) => (
      <MembershipProvider value={membership}>
        <ProjectProvider value={{ project, setProject: vi.fn() }}>
          {editable === undefined ? (
            children
          ) : (
            <EditableWhen editable={editable}>{children}</EditableWhen>
          )}
        </ProjectProvider>
      </MembershipProvider>
    ),
  });
  return result.current;
}

describe("useWorldReadOnly", () => {
  it("shows edit controls to an Author/GM", () => {
    expect(inWorld(useWorldReadOnly, member({ role: "AUTHOR" }))).toBe(false);
  });

  it("hides edit controls from a player", () => {
    expect(inWorld(useWorldReadOnly, member())).toBe(true);
  });

  it("hides edit controls from an author viewing the world as a player", () => {
    expect(
      inWorld(
        useWorldReadOnly,
        member({ viewingAs: { memberId: "member-mira", name: "Mira" } }),
      ),
    ).toBe(true);
  });

  it("shows a player the edit controls a page marks editable for them", () => {
    expect(inWorld(useWorldReadOnly, member(), true)).toBe(false);
  });
});

describe("useCanEditCharacter", () => {
  it("lets a player edit their assigned character", () => {
    expect(inWorld(() => useCanEditCharacter("kael"), member())).toBe(true);
  });

  it("keeps a player from editing a character not assigned to them", () => {
    expect(inWorld(() => useCanEditCharacter("orrin"), member())).toBe(false);
  });

  it("answers an author viewing as the player as it answers the player", () => {
    const preview = member({
      viewingAs: { memberId: "member-mira", name: "Mira" },
    });
    expect(inWorld(() => useCanEditCharacter("kael"), preview)).toBe(true);
    expect(inWorld(() => useCanEditCharacter("orrin"), preview)).toBe(false);
  });
});

describe("useIsAuthor", () => {
  const inProject = (
    value: { readOnlySince?: string; viewerReadOnly?: boolean },
    membership: MyWorldMembership | null = null,
  ) =>
    renderHook(() => [useIsAuthor(), useCanAuthor()], {
      wrapper: ({ children }) => (
        <ProjectProvider
          value={{
            project: { ...project, readOnlySince: value.readOnlySince ?? null },
            setProject: vi.fn(),
            viewerReadOnly: value.viewerReadOnly,
          }}
        >
          <MembershipProvider value={membership}>{children}</MembershipProvider>
        </ProjectProvider>
      ),
    }).result.current;

  it("stays true for an author whose world is read-only, though they can't edit it", () => {
    expect(inProject({})).toEqual([true, true]);
    expect(inProject({ readOnlySince: "2026-10-01T00:00:00.000Z" })).toEqual([
      true,
      false,
    ]);
  });

  it("is false for a player and for a member over the plan's limits", () => {
    expect(inProject({}, member())).toEqual([false, false]);
    expect(inProject({ viewerReadOnly: true })).toEqual([false, false]);
  });
});
