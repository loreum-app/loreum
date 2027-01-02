import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { SharedRedis } from "../redis/shared-redis";

// A hash from credential hash to "<expiry in ms, or inf>:<user id>". Releases
// before 0.22 keep a sorted set in "credentials:live", so this one has keys of
// its own and both can run at once.
const LIVE_KEY = "credentials:users";
const STAGING_KEY = "credentials:users:staging";
const REFRESH_LOCK_KEY = "credentials:users:refresh";
const REFRESH_INTERVAL_MS = 5 * 60_000;
// Rows written by transactions that started before a rebuild read its
// snapshot can commit after it; the catch-up pass looks back this far.
const CATCH_UP_MARGIN_MS = 60_000;
const BATCH = 1000;

interface Credential {
  hash: string;
  expiresAt: Date | null;
  userId: string;
}

/**
 * The sha256 hashes of every live API key and OAuth access token with the
 * user each one acts as, kept in Redis so all API processes share one copy.
 * Rate limiting uses it to count a bearer token against its user without a
 * database query per request. It never grants access: the route's auth guard
 * still checks the token fully.
 *
 * The services that issue and revoke credentials update the set as they do.
 * Each entry holds its expiry, so an expired credential stops counting
 * at once. A rebuild from the database every five minutes, and at startup,
 * repairs anything those updates missed, such as rows removed by a cascading
 * delete or writes made while Redis was unreachable.
 */
@Injectable()
export class LiveCredentials
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger("LiveCredentials");
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: SharedRedis,
  ) {}

  async onApplicationBootstrap() {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /**
   * The user a live credential acts as. Null when the hash is unknown or
   * expired, and when Redis cannot answer.
   */
  async userOf(hash: string): Promise<string | null> {
    if (!this.redis.ready) return null;
    try {
      const entry = await this.redis.hget(LIVE_KEY, hash);
      const [, expiry, userId] = /^(\d+|inf):(.+)$/.exec(entry ?? "") ?? [];
      if (!userId) return null;
      return expiry === "inf" || Number(expiry) > Date.now() ? userId : null;
    } catch {
      return null;
    }
  }

  /**
   * Records a credential that was issued or whose expiry changed. Never throws: if Redis is down the
   * credential is counted against its client's IP until the next rebuild.
   */
  async add(
    hash: string,
    expiresAt: Date | null,
    userId: string,
  ): Promise<void> {
    await this.write(() =>
      this.redis.hset(LIVE_KEY, hash, entryOf({ hash, expiresAt, userId })),
    );
  }

  /** Removes revoked credentials. Never throws, for the same reason. */
  async remove(hashes: string[]): Promise<void> {
    if (hashes.length === 0) return;
    await this.write(() => this.redis.hdel(LIVE_KEY, ...hashes));
  }

  /** Rebuilds the set unless another process did so in the last interval. */
  async refresh(): Promise<void> {
    try {
      const locked = await this.redis.set(
        REFRESH_LOCK_KEY,
        "1",
        "PX",
        REFRESH_INTERVAL_MS - 10_000,
        "NX",
      );
      if (locked === "OK") await this.rebuild();
    } catch (error) {
      this.logger.error(
        `Could not rebuild live credentials: ${(error as Error).message}`,
      );
    }
  }

  /** Replaces the set with the live credentials in the database. */
  async rebuild(): Promise<void> {
    const startedAt = Date.now();
    const live = await this.liveCredentials();
    const swap = this.redis.multi().del(STAGING_KEY);
    for (let i = 0; i < live.length; i += BATCH) {
      swap.hset(
        STAGING_KEY,
        ...live.slice(i, i + BATCH).flatMap((c) => [c.hash, entryOf(c)]),
      );
    }
    if (live.length > 0) swap.rename(STAGING_KEY, LIVE_KEY);
    else swap.del(LIVE_KEY);
    await swap.exec();

    // Issues and revocations made while the snapshot was read were written to
    // the old set, which the swap replaced. Apply them again.
    const since = new Date(startedAt - CATCH_UP_MARGIN_MS);
    for (const c of await this.liveCredentials(since)) {
      await this.redis.hset(LIVE_KEY, c.hash, entryOf(c));
    }
    const revoked = await this.revokedSince(since);
    if (revoked.length > 0) await this.redis.hdel(LIVE_KEY, ...revoked);
  }

  private async liveCredentials(createdSince?: Date): Promise<Credential[]> {
    const now = new Date();
    const created = createdSince ? { createdAt: { gte: createdSince } } : {};
    const [keys, tokens] = await Promise.all([
      this.prisma.apiKey.findMany({
        where: {
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          ...created,
        },
        select: { keyHash: true, expiresAt: true, userId: true },
      }),
      this.prisma.oAuthAccessToken.findMany({
        where: {
          expiresAt: { gt: now },
          connection: { revokedAt: null },
          ...created,
        },
        select: {
          tokenHash: true,
          expiresAt: true,
          connection: { select: { userId: true } },
        },
      }),
    ]);
    return [
      ...keys.map(({ keyHash, expiresAt, userId }) => ({
        hash: keyHash,
        expiresAt,
        userId,
      })),
      ...tokens.map(({ tokenHash, expiresAt, connection }) => ({
        hash: tokenHash,
        expiresAt,
        userId: connection.userId,
      })),
    ];
  }

  private async revokedSince(since: Date): Promise<string[]> {
    const [keys, tokens] = await Promise.all([
      this.prisma.apiKey.findMany({
        where: { revokedAt: { gte: since } },
        select: { keyHash: true },
      }),
      this.prisma.oAuthAccessToken.findMany({
        where: { connection: { revokedAt: { gte: since } } },
        select: { tokenHash: true },
      }),
    ]);
    return [...keys.map((k) => k.keyHash), ...tokens.map((t) => t.tokenHash)];
  }

  private async write(command: () => Promise<unknown>) {
    try {
      await command();
    } catch (error) {
      this.logger.warn(
        `Could not update live credentials; the next rebuild will: ${(error as Error).message}`,
      );
    }
  }
}

function entryOf({ expiresAt, userId }: Credential): string {
  return `${expiresAt ? expiresAt.getTime() : "inf"}:${userId}`;
}
