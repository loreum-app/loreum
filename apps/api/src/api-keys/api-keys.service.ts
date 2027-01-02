import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import * as crypto from "crypto";
import type { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { LiveCredentials } from "../throttle/live-credentials";
import { CreateApiKeyDto } from "./dto/create-api-key.dto";

const KEY_PREFIX = "lrm_";
const KEY_BYTES = 32;

/** The most live keys one person may have for one world. */
export const MAX_LIVE_KEYS = 50;

function hashKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

@Injectable()
export class ApiKeysService {
  constructor(
    private prisma: PrismaService,
    private liveCredentials: LiveCredentials,
  ) {}

  async create(projectId: string, userId: string, dto: CreateApiKeyDto) {
    const rawKey = KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString("hex");

    const keyHash = hashKey(rawKey);
    const apiKey = await this.prisma.$transaction(async (tx) => {
      // Keys made at the same moment are counted one after the other.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`api-keys:${projectId}:${userId}`}))`;
      const live = await tx.apiKey.count({
        where: {
          projectId,
          userId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      });
      if (live >= MAX_LIVE_KEYS) {
        throw new ConflictException(
          `You have ${MAX_LIVE_KEYS} API keys for this world. Revoke one you no longer use, then make a new one.`,
        );
      }
      return tx.apiKey.create({
        data: {
          projectId,
          userId,
          name: dto.name,
          keyHash,
          permissions: dto.permissions ?? "READ_WRITE",
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        },
        select: {
          id: true,
          name: true,
          permissions: true,
          expiresAt: true,
          createdAt: true,
        },
      });
    });
    await this.liveCredentials.add(keyHash, apiKey.expiresAt, userId);

    // Return the raw key exactly once — it cannot be recovered after this
    return { ...apiKey, key: rawKey };
  }

  /** The world's live keys; with `userId`, only the keys that user made. */
  async listByProject(projectId: string, userId?: string) {
    return this.prisma.apiKey.findMany({
      where: { projectId, revokedAt: null, userId },
      select: {
        id: true,
        name: true,
        permissions: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /** With `userId`, only a key that user made can be revoked. */
  async revoke(keyId: string, projectId: string, userId?: string) {
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id: keyId },
      select: {
        id: true,
        projectId: true,
        userId: true,
        revokedAt: true,
        keyHash: true,
      },
    });

    if (
      !apiKey ||
      apiKey.projectId !== projectId ||
      (userId !== undefined && apiKey.userId !== userId)
    ) {
      throw new NotFoundException("API key not found");
    }

    if (apiKey.revokedAt) {
      return;
    }

    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { revokedAt: new Date() },
    });
    await this.liveCredentials.remove([apiKey.keyHash]);
  }

  /**
   * Ends every key the user made for the world, as part of ending their
   * membership. A key made through an access check that was already passed
   * can be added after this, so a rejoining member's keys are ended too.
   */
  async revokeAllOf(
    member: { projectId: string; userId: string },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const keys = await tx.apiKey.findMany({
      where: { ...member, revokedAt: null },
      select: { id: true, keyHash: true },
    });
    if (!keys.length) return;
    await tx.apiKey.updateMany({
      where: { id: { in: keys.map(({ id }) => id) } },
      data: { revokedAt: new Date() },
    });
    await this.liveCredentials.remove(keys.map(({ keyHash }) => keyHash));
  }

  /**
   * Validate a raw API key string. Returns the key record with project info
   * if valid, or null if the token isn't an API key.
   */
  /**
   * The key behind a raw API key, with its project and whether the
   * project's owner proved their address. Callers refuse a key whose owner
   * has not (an owner can't create keys before verifying, so only an
   * account whose address became unproven has one).
   */
  async validate(rawKey: string) {
    if (!rawKey.startsWith(KEY_PREFIX)) {
      throw new UnauthorizedException("Invalid API key");
    }

    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash: hashKey(rawKey) },
      include: {
        project: {
          select: {
            id: true,
            slug: true,
            ownerId: true,
            visibility: true,
            owner: { select: { emailVerified: true } },
          },
        },
      },
    });

    if (!apiKey) {
      throw new UnauthorizedException("Invalid API key");
    }

    if (apiKey.revokedAt) {
      throw new UnauthorizedException("API key has been revoked");
    }

    if (apiKey.expiresAt && apiKey.expiresAt < new Date()) {
      throw new UnauthorizedException("API key has expired");
    }

    // Update lastUsedAt in the background
    this.prisma.apiKey
      .update({
        where: { id: apiKey.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {});

    return apiKey;
  }
}
