import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MyWorldMembership, Project } from "@loreum/types";
import { ProjectProvider } from "@/lib/project-context";
import { MembershipProvider, useWorldAccess } from "./members";

let user: { id: string } | null = null;
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user }),
}));

const SALTMERE: Project = {
  id: "project-1",
  name: "Saltmere",
  slug: "saltmere",
  description: null,
  visibility: "PRIVATE",
  ownerId: "dana",
  usePronouns: false,
  kind: "GAME",
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function accessFor(
  signedIn: string,
  membership: MyWorldMembership | null,
): ReturnType<typeof useWorldAccess> {
  user = { id: signedIn };
  const { result } = renderHook(() => useWorldAccess(), {
    wrapper: ({ children }) => (
      <MembershipProvider value={membership}>
        <ProjectProvider value={{ project: SALTMERE, setProject: () => {} }}>
          {children}
        </ProjectProvider>
      </MembershipProvider>
    ),
  });
  return result.current;
}

const membership = (
  overrides: Partial<MyWorldMembership>,
): MyWorldMembership => ({
  world: {
    slug: "saltmere",
    name: "Saltmere",
    description: null,
    kind: "GAME",
    theme: "loreum",
    ownerName: "Dana",
  },
  role: "AUTHOR",
  isAdmin: true,
  status: "ACTIVE",
  characters: [],
  abilities: { comment: true, partyNotes: true },
  ...overrides,
});

describe("useWorldAccess", () => {
  it("gives the owner owner access when no membership loaded", () => {
    expect(accessFor("dana", null)).toEqual({
      isOwner: true,
      isAdmin: true,
      readOnly: false,
    });
  });

  it("gives anyone else no access when no membership loaded", () => {
    expect(accessFor("ravi", null)).toEqual({
      isOwner: false,
      isAdmin: false,
      readOnly: true,
    });
  });

  it("treats a read-only member as read-only", () => {
    expect(
      accessFor("ravi", membership({ isAdmin: false, status: "READ_ONLY" })),
    ).toEqual({ isOwner: false, isAdmin: false, readOnly: true });
  });
});
