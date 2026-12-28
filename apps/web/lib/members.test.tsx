import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MyWorldMembership, Project } from "@loreum/types";
import { ProjectProvider } from "@/lib/project-context";
import {
  canEditCharacter,
  MembershipProvider,
  useWorldAccess,
  type WorldAccess,
} from "./members";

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
  kind: "TABLETOP",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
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
  world: Project = SALTMERE,
): WorldAccess {
  user = { id: signedIn };
  const { result } = renderHook(() => useWorldAccess(), {
    wrapper: ({ children }) => (
      <MembershipProvider value={membership}>
        <ProjectProvider value={{ project: world, setProject: () => {} }}>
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
    kind: "TABLETOP",
    theme: "loreum",
    ownerName: "Dana",
  },
  role: "AUTHOR",
  isAdmin: true,
  status: "ACTIVE",
  characters: [],
  viewingAs: null,
  abilities: { comment: true, partyNotes: true, connectAi: true },
  ...overrides,
});

const KAEL = { id: "kael", slug: "kael", name: "Kael" };
const ORRIN = { id: "orrin", slug: "orrin", name: "Orrin" };

describe("useWorldAccess", () => {
  it("gives the owner owner access when no membership loaded", () => {
    expect(accessFor("dana", null)).toEqual({
      isOwner: true,
      isAdmin: true,
      readOnly: false,
      viewingAs: null,
      canAuthor: true,
      playerCharacterIds: [],
    });
  });

  it("gives anyone else no access when no membership loaded", () => {
    expect(accessFor("ravi", null)).toEqual({
      isOwner: false,
      isAdmin: false,
      readOnly: true,
      viewingAs: null,
      canAuthor: false,
      playerCharacterIds: [],
    });
  });

  it("lets an active Author/GM author without admin rights", () => {
    expect(accessFor("ravi", membership({ isAdmin: false }))).toEqual({
      isOwner: false,
      isAdmin: false,
      readOnly: false,
      viewingAs: null,
      canAuthor: true,
      playerCharacterIds: [],
    });
  });

  it("treats a read-only member as read-only", () => {
    expect(
      accessFor("ravi", membership({ isAdmin: false, status: "READ_ONLY" })),
    ).toEqual({
      isOwner: false,
      isAdmin: false,
      readOnly: true,
      viewingAs: null,
      canAuthor: false,
      playerCharacterIds: [],
    });
  });

  it("lets a player edit only their assigned characters", () => {
    expect(
      accessFor(
        "mira",
        membership({ role: "PLAYER", isAdmin: false, characters: [KAEL] }),
      ),
    ).toEqual({
      isOwner: false,
      isAdmin: false,
      readOnly: false,
      viewingAs: null,
      canAuthor: false,
      playerCharacterIds: ["kael"],
    });
  });

  it("shows an author viewing the world as a player the controls that player has", () => {
    expect(
      accessFor(
        "dana",
        membership({
          role: "PLAYER",
          isAdmin: false,
          characters: [KAEL],
          viewingAs: { memberId: "member-mira", name: "Mira" },
        }),
      ),
    ).toEqual({
      isOwner: false,
      isAdmin: false,
      readOnly: false,
      viewingAs: { memberId: "member-mira", name: "Mira" },
      canAuthor: false,
      playerCharacterIds: ["kael"],
    });
  });

  it("lets nobody edit in a world over the owner's plan limits", () => {
    const readOnlyWorld = {
      ...SALTMERE,
      readOnlySince: "2026-12-01T00:00:00.000Z",
    };
    expect(
      accessFor("dana", membership({ role: "OWNER" }), readOnlyWorld),
    ).toMatchObject({ canAuthor: false, playerCharacterIds: [] });
    expect(
      accessFor(
        "mira",
        membership({ role: "PLAYER", isAdmin: false, characters: [KAEL] }),
        readOnlyWorld,
      ),
    ).toMatchObject({ canAuthor: false, playerCharacterIds: [] });
  });
});

describe("canEditCharacter", () => {
  const player: WorldAccess = {
    isOwner: false,
    isAdmin: false,
    readOnly: false,
    viewingAs: null,
    canAuthor: false,
    playerCharacterIds: ["kael"],
  };

  it("lets a player edit their own character", () => {
    expect(canEditCharacter(player, KAEL.id)).toBe(true);
  });

  it("keeps a player from editing another player's character", () => {
    expect(canEditCharacter(player, ORRIN.id)).toBe(false);
  });

  it("lets an author edit any character", () => {
    expect(
      canEditCharacter(
        { ...player, canAuthor: true, playerCharacterIds: [] },
        ORRIN.id,
      ),
    ).toBe(true);
  });
});
