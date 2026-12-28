import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { WORLD_KIND_RULES } from "@loreum/types";
import type { Project, WorldMember } from "../../generated/prisma/client";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { statusCalendarOf } from "../timeline/era-calendar";
import { boundEventSelect } from "../timeline/period-bounds";
import { storyMoment, type StoryMoment } from "./world-knowledge";
import { Visibility, type PlayerSheetSettings } from "./visibility";
import {
  canConnectMcp,
  grantAllows,
  VIEW_AS_LEVELS,
  VIEW_AS_WRITE_REFUSED,
  memberStatusInEffect,
  type ViewAs,
  type WorldAccessGrant,
  type WorldAccessLevel,
  type WorldPrincipal,
  type WorldViewer,
} from "./world-viewer";

const OWNER_GRANT: WorldAccessGrant = {
  role: "OWNER",
  isAdmin: true,
  member: null,
};

const MEMBER_GRANT_SELECT = {
  id: true,
  role: true,
  status: true,
  statusReason: true,
  isAdmin: true,
  canConnectAi: true,
} as const;

type MemberGrantRow = Pick<
  WorldMember,
  "id" | "role" | "status" | "statusReason" | "isAdmin" | "canConnectAi"
>;

const ACCESSIBLE_WORLD_SELECT = {
  id: true,
  slug: true,
  name: true,
  ownerId: true,
} as const;

/** A world as worldsOf lists it. */
export type AccessibleWorld = Pick<Project, "id" | "slug" | "name" | "ownerId">;

/**
 * Decides who may use a world and makes the WorldViewer that the rest of a
 * request works with. Every workspace route, API key, and MCP connection
 * goes through here.
 */
@Injectable()
export class WorldAccessService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
  ) {}

  /**
   * The viewer for the world with this slug. Someone with no role in the
   * world gets the same 404 as a slug that does not exist, so a private
   * world's slug reveals nothing. A role too low for the level gets 403.
   */
  async resolve(
    slug: string,
    principal: WorldPrincipal,
    level: WorldAccessLevel,
    viewAs?: ViewAs,
  ): Promise<WorldViewer> {
    const project = await this.prisma.project.findUnique({ where: { slug } });
    return this.viewerFor(project, principal, level, viewAs);
  }

  /** As resolve, for callers that hold the world's id, such as MCP tools. */
  async resolveById(
    projectId: string,
    principal: WorldPrincipal,
    level: WorldAccessLevel,
    viewAs?: ViewAs,
  ): Promise<WorldViewer> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    return this.viewerFor(project, principal, level, viewAs);
  }

  /**
   * The ids of the characters assigned to a player member, which they may
   * edit and read in full.
   */
  async characterIdsOf(memberId: string): Promise<string[]> {
    const rows = await this.prisma.characterAssignment.findMany({
      where: { memberId },
      select: { entityId: true },
    });
    return rows.map((row) => row.entityId);
  }

  /**
   * What a grant lets its holder see in the world. `at` stands in for the
   * players' present.
   */
  async visibilityFor(
    projectId: string,
    grant: WorldAccessGrant,
    at?: StoryMoment,
  ): Promise<Visibility> {
    if (grant.role !== "PLAYER") return Visibility.all();
    const [ownCharacterIds, settings] = await Promise.all([
      grant.member ? this.characterIdsOf(grant.member.id) : [],
      this.playerSettingsOf(projectId),
    ]);
    return Visibility.load(this.prisma, projectId, {
      audience: "player",
      memberId: grant.member?.id ?? null,
      ownCharacterIds,
      at,
      ...settings,
    });
  }

  /** Whether a grant lets its holder open the storyboard at all. */
  async readsStoryboard(
    projectId: string,
    grant: WorldAccessGrant,
  ): Promise<boolean> {
    if (grant.role !== "PLAYER") return true;
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { playersSeeStoryboard: true },
    });
    return project.playersSeeStoryboard;
  }

  /**
   * What the world's settings let its players see: the storyboard, and which
   * characters' sheets in a tabletop game, or null in other worlds, whose
   * readers follow each type's wiki switch. Read on every request and never
   * cached with the world's hidden records: assigning a character and
   * changing these settings don't move the world's version.
   */
  private async playerSettingsOf(projectId: string): Promise<{
    playerSheets: PlayerSheetSettings | null;
    storyboard: boolean;
  }> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: {
        kind: true,
        playersSeePartySheets: true,
        playersSeeNpcSheets: true,
        playersSeeStoryboard: true,
      },
    });
    const storyboard = project.playersSeeStoryboard;
    if (!WORLD_KIND_RULES[project.kind].playedAtTable) {
      return { playerSheets: null, storyboard };
    }
    const assigned = await this.prisma.characterAssignment.findMany({
      where: {
        projectId,
        member: { role: "PLAYER", status: { not: "REMOVED" } },
      },
      select: { entityId: true },
    });
    return {
      playerSheets: {
        partyCharacterIds: new Set(assigned.map((row) => row.entityId)),
        party: project.playersSeePartySheets,
        npcs: project.playersSeeNpcSheets,
      },
      storyboard,
    };
  }

  /**
   * Who the user is in the world, or null when they have no role. Members
   * count only while collaboration is on; with it off the owner is the
   * world's only role, as before members existed. A removed member has none.
   */
  async accessOf(
    project: Pick<Project, "id" | "ownerId">,
    userId: string,
  ): Promise<WorldAccessGrant | null> {
    if (project.ownerId === userId) return OWNER_GRANT;
    if (!this.config.collaboration.enabled) return null;
    const member = await this.prisma.worldMember.findUnique({
      where: { projectId_userId: { projectId: project.id, userId } },
      select: MEMBER_GRANT_SELECT,
    });
    return member && this.memberGrant(member);
  }

  /**
   * Every world the user owns or belongs to, with who they are in it, by the
   * rules of accessOf. Owned worlds come first, then shared ones, each by
   * name.
   */
  async worldsOf(
    userId: string,
  ): Promise<{ project: AccessibleWorld; grant: WorldAccessGrant }[]> {
    const [owned, memberships] = await Promise.all([
      this.prisma.project.findMany({
        where: { ownerId: userId },
        select: ACCESSIBLE_WORLD_SELECT,
        orderBy: { name: "asc" },
      }),
      this.config.collaboration.enabled
        ? this.prisma.worldMember.findMany({
            where: { userId, status: { not: "REMOVED" } },
            select: {
              ...MEMBER_GRANT_SELECT,
              project: { select: ACCESSIBLE_WORLD_SELECT },
            },
            orderBy: { project: { name: "asc" } },
          })
        : Promise.resolve([]),
    ]);
    return [
      ...owned.map((project) => ({ project, grant: OWNER_GRANT })),
      ...memberships.flatMap(({ project, ...member }) => {
        const grant = this.memberGrant(member);
        return grant ? [{ project, grant }] : [];
      }),
    ];
  }

  private memberGrant(member: MemberGrantRow): WorldAccessGrant | null {
    if (member.status === "REMOVED") return null;
    const status = memberStatusInEffect(
      { status: member.status, statusReason: member.statusReason },
      this.config.billing.enabled,
    );
    return {
      role: member.role,
      // A READ_ONLY member edits nothing, admin settings included.
      isAdmin:
        member.role === "AUTHOR" && member.isAdmin && status === "ACTIVE",
      member: {
        id: member.id,
        status,
        canConnectAi: member.canConnectAi,
      },
    };
  }

  private async viewerFor(
    project: Project | null,
    principal: WorldPrincipal,
    level: WorldAccessLevel,
    viewAs?: ViewAs,
  ): Promise<WorldViewer> {
    const own = project && (await this.accessOf(project, principal.userId));
    if (!project || !own) {
      throw new NotFoundException("Project not found");
    }
    // A key or connection stops working once its creator may no longer
    // connect AI tools, such as a player whose ability was turned off.
    if (principal.credential && !canConnectMcp(own)) {
      throw new NotFoundException("Project not found");
    }
    let grant = own;
    let viewingAs: WorldViewer["viewingAs"] = null;
    let at: StoryMoment | undefined;
    if (viewAs !== undefined) {
      const preview = await this.previewGrant(project, own, viewAs.memberId);
      grant = preview.grant;
      viewingAs = { memberId: viewAs.memberId, userId: preview.userId };
      if (viewAs.atEventId !== undefined) {
        at = await this.momentOf(project, viewAs.atEventId);
      }
      if (!VIEW_AS_LEVELS.has(level)) {
        throw new ForbiddenException(VIEW_AS_WRITE_REFUSED);
      }
    } else if (!grantAllows(grant, level)) {
      throw new ForbiddenException("Your role in this world can't do this");
    }
    let visibility: Promise<Visibility> | undefined;
    const viewerGrant = grant;
    // The one place a WorldViewer is made; see WorldViewer.
    return {
      project,
      principal,
      ...viewerGrant,
      viewingAs,
      visibility: () =>
        (visibility ??= this.visibilityFor(project.id, viewerGrant, at)),
    } as WorldViewer;
  }

  /** An event of the world as the point in the story to preview it at. */
  private async momentOf(
    project: Project,
    eventId: string,
  ): Promise<StoryMoment> {
    const event = await this.prisma.timelineEvent.findFirst({
      where: { id: eventId, projectId: project.id },
      select: boundEventSelect,
    });
    if (!event) throw new NotFoundException("Event not found in this world");
    return storyMoment(
      { set: true, event, date: null, dateValue: null, dateWritten: null },
      statusCalendarOf(project),
    )!;
  }

  /**
   * The grant of the player an author previews. Only the owner and
   * Authors/GMs may preview, and only a player of this world; anyone else
   * gets the same answer as a request without the preview.
   */
  private async previewGrant(
    project: Project,
    own: WorldAccessGrant,
    memberId: string,
  ): Promise<{ grant: WorldAccessGrant; userId: string }> {
    if (own.role === "PLAYER") {
      throw new ForbiddenException(
        "Only authors can view the world as a player",
      );
    }
    const member = await this.prisma.worldMember.findFirst({
      where: {
        id: memberId,
        projectId: project.id,
        role: "PLAYER",
        status: { not: "REMOVED" },
      },
      select: { ...MEMBER_GRANT_SELECT, userId: true },
    });
    const grant = member && this.memberGrant(member);
    if (!member || !grant) {
      throw new NotFoundException("Player not found in this world");
    }
    return { grant, userId: member.userId };
  }
}
