import { Injectable } from "@nestjs/common";
import { EntitlementsService } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";

/**
 * The problems a world's authors chose to leave as they are. Each is stored
 * by a key made from the facts it rests on, and no text: once one of those
 * changes, the problem has another key and is shown again.
 */
@Injectable()
export class DismissalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** Which of the keys were dismissed. */
  async among(
    projectId: string,
    keys: readonly string[],
  ): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const rows = await this.prisma.dismissedProblem.findMany({
      where: { projectId },
      select: { key: true },
    });
    const wanted = new Set(keys);
    return new Set(rows.map(({ key }) => key).filter((key) => wanted.has(key)));
  }

  async dismiss(projectId: string, key: string): Promise<void> {
    await this.entitlements.assertProjectWritable(this.prisma, projectId);
    await this.prisma.dismissedProblem.createMany({
      data: [{ projectId, key }],
      skipDuplicates: true,
    });
  }

  async restore(projectId: string, key: string): Promise<void> {
    await this.entitlements.assertProjectWritable(this.prisma, projectId);
    await this.prisma.dismissedProblem.deleteMany({
      where: { projectId, key },
    });
  }
}
