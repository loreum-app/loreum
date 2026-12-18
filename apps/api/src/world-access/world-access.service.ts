import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Project } from "../../generated/prisma/client";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import {
  grantAllows,
  type WorldAccessGrant,
  type WorldAccessLevel,
  type WorldPrincipal,
  type WorldViewer,
} from "./world-viewer";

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
  ): Promise<WorldViewer> {
    const project = await this.prisma.project.findUnique({ where: { slug } });
    return this.viewerFor(project, principal, level);
  }

  /** As resolve, for callers that hold the world's id, such as MCP tools. */
  async resolveById(
    projectId: string,
    principal: WorldPrincipal,
    level: WorldAccessLevel,
  ): Promise<WorldViewer> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    return this.viewerFor(project, principal, level);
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
    if (project.ownerId === userId) {
      return { role: "OWNER", isAdmin: true, member: null };
    }
    if (!this.config.collaboration.enabled) return null;
    const member = await this.prisma.worldMember.findUnique({
      where: { projectId_userId: { projectId: project.id, userId } },
      select: { id: true, role: true, status: true, isAdmin: true },
    });
    if (!member || member.status === "REMOVED") return null;
    return {
      role: member.role,
      // A READ_ONLY member edits nothing, admin settings included.
      isAdmin:
        member.role === "AUTHOR" &&
        member.isAdmin &&
        member.status === "ACTIVE",
      member: { id: member.id, status: member.status },
    };
  }

  private async viewerFor(
    project: Project | null,
    principal: WorldPrincipal,
    level: WorldAccessLevel,
  ): Promise<WorldViewer> {
    const grant = project && (await this.accessOf(project, principal.userId));
    if (!project || !grant) {
      throw new NotFoundException("Project not found");
    }
    if (!grantAllows(grant, level)) {
      throw new ForbiddenException("Your role in this world can't do this");
    }
    // The one place a WorldViewer is made; see WorldViewer.
    return { project, principal, ...grant } as WorldViewer;
  }
}
