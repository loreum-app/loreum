import type { ReactNode } from "react";
import type { MyWorldMembership, Project, WorldKind } from "@loreum/types";
import { MembershipProvider } from "@/lib/members";
import { ProjectProvider } from "@/lib/project-context";

/** A tabletop world for tests of the quest screens. */
export function WorldProvider({
  kind = "TABLETOP",
  role = "OWNER",
  readOnly = false,
  liveUpdates = false,
  children,
}: {
  kind?: WorldKind;
  role?: MyWorldMembership["role"];
  readOnly?: boolean;
  /** The server tells open pages what others change. */
  liveUpdates?: boolean;
  children: ReactNode;
}) {
  const project: Project = {
    id: "project-reach",
    name: "Kestrel Reach",
    slug: "reach",
    description: null,
    visibility: "PRIVATE",
    ownerId: "dana",
    usePronouns: false,
    kind,
    playersSeePartySheets: true,
    playersSeeNpcSheets: false,
    playersSeeStoryboard: false,
    theme: "loreum",
    creditKind: "NONE",
    creditName: null,
    creditUrl: null,
    grandfathered: false,
    ...(liveUpdates && { liveUpdates }),
    readOnlySince: readOnly ? "2026-12-01T00:00:00.000Z" : null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const membership: MyWorldMembership = {
    world: {
      slug: project.slug,
      name: project.name,
      description: null,
      kind,
      theme: "loreum",
      ownerName: "Dana",
    },
    role,
    isAdmin: role === "OWNER",
    status: "ACTIVE",
    characters: [],
    viewingAs: null,
    abilities: { comment: true, partyNotes: true, connectAi: true },
  };
  return (
    <MembershipProvider value={membership}>
      <ProjectProvider value={{ project, setProject: () => undefined }}>
        {children}
      </ProjectProvider>
    </MembershipProvider>
  );
}
