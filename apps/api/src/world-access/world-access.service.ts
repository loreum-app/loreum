import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Project } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  roleAllows,
  type WorldAccessLevel,
  type WorldPrincipal,
  type WorldRole,
  type WorldViewer,
} from "./world-viewer";

/**
 * Decides who may use a world and makes the WorldViewer that the rest of a
 * request works with. Every workspace route, API key, and MCP connection
 * goes through here.
 */
@Injectable()
export class WorldAccessService {
  constructor(private prisma: PrismaService) {}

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
   * The user's role in the world, or null when they have none. Async
   * because member roles will be read from the database.
   */
   
  async roleOf(
    project: Pick<Project, "id" | "ownerId">,
    userId: string,
  ): Promise<WorldRole | null> {
    return project.ownerId === userId ? "OWNER" : null;
  }

  private async viewerFor(
    project: Project | null,
    principal: WorldPrincipal,
    level: WorldAccessLevel,
  ): Promise<WorldViewer> {
    const role = project && (await this.roleOf(project, principal.userId));
    if (!project || !role) {
      throw new NotFoundException("Project not found");
    }
    if (!roleAllows(role, level)) {
      throw new ForbiddenException("Your role in this world can't do this");
    }
    // The one place a WorldViewer is made; see WorldViewer.
    return { project, principal, role } as WorldViewer;
  }
}
