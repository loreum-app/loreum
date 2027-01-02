import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { CollabMode } from "@loreum/types";
import { EntitlementsService } from "../billing/entitlements.service";
import { displayName } from "../members/member-abilities";
import { PrismaService } from "../prisma/prisma.service";
import { WorldAccessService } from "../world-access/world-access.service";
import { grantAllows, type WorldViewer } from "../world-access/world-viewer";
import type { AuthorsRoom } from "./room";

/** The signed-in session a socket acts for, in one world. */
export interface CollabSession {
  userId: string;
  sessionId: string;
  projectId: string;
}

/** What a session may do in a world, and how others there see the person. */
export interface CollabGrant {
  mode: CollabMode;
  /** A player joins only the rooms of their own pages. */
  isPlayer: boolean;
  ownerId: string;
  name: string;
  avatarUrl: string | null;
}

/** Decides who may join a world's rooms, and whether they may type. */
@Injectable()
export class CollabAccess {
  constructor(
    private readonly prisma: PrismaService,
    private readonly worldAccess: WorldAccessService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /**
   * What the session may do in the world now, or null when it ended or the
   * person has no role there.
   */
  async check(who: CollabSession): Promise<CollabGrant | null> {
    const session = await this.prisma.session.findUnique({
      where: { id: who.sessionId },
      select: {
        userId: true,
        isValid: true,
        expiresAt: true,
        user: { select: { name: true, username: true, avatarUrl: true } },
      },
    });
    if (
      !session?.isValid ||
      session.userId !== who.userId ||
      session.expiresAt <= new Date()
    ) {
      return null;
    }
    try {
      const viewer = await this.worldAccess.resolveById(
        who.projectId,
        { userId: who.userId },
        "read",
      );
      return {
        mode: this.modeOf(viewer),
        isPlayer: viewer.role === "PLAYER",
        ownerId: viewer.project.ownerId,
        name: displayName(session.user),
        avatarUrl: session.user.avatarUrl,
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        return null;
      }
      throw error;
    }
  }

  modeOf(viewer: WorldViewer): CollabMode {
    return grantAllows(viewer, "author") &&
      !this.entitlements.isReadOnly(viewer.project)
      ? "edit"
      : "read";
  }

  async recordExists({
    projectId,
    model,
    id,
  }: Omit<AuthorsRoom, "field">): Promise<boolean> {
    // A style guide's row is made by its first save.
    if (model === "StyleGuide") return id === projectId;
    const where = { id, projectId };
    const count = {
      Entity: () => this.prisma.entity.count({ where }),
      LoreArticle: () => this.prisma.loreArticle.count({ where }),
      Scene: () => this.prisma.scene.count({ where }),
      Plotline: () => this.prisma.plotline.count({ where }),
      Work: () => this.prisma.work.count({ where }),
      TimelineEvent: () => this.prisma.timelineEvent.count({ where }),
      Relationship: () => this.prisma.relationship.count({ where }),
      Quest: () => this.prisma.quest.count({ where }),
      Conversation: () => this.prisma.conversation.count({ where }),
      Map: () => this.prisma.map.count({ where }),
    }[model];
    return (await count()) > 0;
  }
}
