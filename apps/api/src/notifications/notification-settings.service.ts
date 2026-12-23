import { Injectable, NotFoundException } from "@nestjs/common";
import type {
  NotificationLevel,
  NotificationSettingsResponse,
  UnsubscribeView,
  WorldNotificationSetting,
} from "@loreum/types";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { WorldAccessService } from "../world-access/world-access.service";
import type { WorldRole } from "../world-access/world-viewer";
import { readUnsubscribeToken } from "./unsubscribe-token";

/** The level of a person who hasn't chosen one, by their role now. */
export function levelInEffect(
  chosen: NotificationLevel | null | undefined,
  role: WorldRole,
): NotificationLevel {
  return chosen ?? (role === "PLAYER" ? "REPLIES" : "ALL");
}

/** What each person wants to be emailed about, per world. */
@Injectable()
export class NotificationSettingsService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private worldAccess: WorldAccessService,
  ) {}

  /** Every world the person owns or belongs to, with its level. */
  async list(userId: string): Promise<NotificationSettingsResponse> {
    const [worlds, chosen] = await Promise.all([
      this.worldAccess.worldsOf(userId),
      this.prisma.notificationSetting.findMany({
        where: { userId },
        select: { projectId: true, level: true },
      }),
    ]);
    const levels = new Map(chosen.map((row) => [row.projectId, row.level]));
    return {
      emailsAvailable: this.config.mail.userEmailEnabled,
      worlds: worlds.map(({ project, grant }) => ({
        projectId: project.id,
        slug: project.slug,
        name: project.name,
        level: levelInEffect(levels.get(project.id), grant.role),
      })),
    };
  }

  /** Saves the person's choice for a world they are in; 404 for any other. */
  async choose(
    userId: string,
    projectId: string,
    level: NotificationLevel,
  ): Promise<WorldNotificationSetting> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, slug: true, name: true, ownerId: true },
    });
    if (!project || !(await this.worldAccess.accessOf(project, userId))) {
      throw new NotFoundException("Project not found");
    }
    await this.save(userId, projectId, level);
    return { projectId, slug: project.slug, name: project.name, level };
  }

  /** What an unsubscribe link is for. Changes nothing. */
  async describe(token: string): Promise<UnsubscribeView> {
    const { userId, projectId } = this.read(token);
    const [project, setting] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, ownerId: true },
      }),
      this.prisma.notificationSetting.findUnique({
        where: { userId_projectId: { userId, projectId } },
        select: { level: true },
      }),
    ]);
    // Someone who left the world isn't told what it is called now.
    const inWorld =
      project && (await this.worldAccess.accessOf(project, userId));
    return {
      worldName: inWorld ? project.name : null,
      off: setting?.level === "NONE",
    };
  }

  /**
   * Turns off the emails an unsubscribe link is for. Safe to repeat. Works
   * for someone who left the world too, so they get none if they come back.
   */
  async unsubscribe(token: string): Promise<UnsubscribeView> {
    const { userId, projectId } = this.read(token);
    const [user, project] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      }),
      this.prisma.project.findUnique({
        where: { id: projectId },
        select: { id: true },
      }),
    ]);
    // With the account or the world deleted there is nothing left to email.
    if (!user || !project) return { worldName: null, off: true };
    await this.save(userId, projectId, "NONE");
    return this.describe(token);
  }

  private read(token: string): { userId: string; projectId: string } {
    const named = readUnsubscribeToken(this.config.jwt.secret, token);
    if (!named) throw new NotFoundException("Unsubscribe link not found");
    return named;
  }

  private async save(
    userId: string,
    projectId: string,
    level: NotificationLevel,
  ): Promise<void> {
    await this.prisma.notificationSetting.upsert({
      where: { userId_projectId: { userId, projectId } },
      create: { userId, projectId, level },
      update: { level },
    });
  }
}
