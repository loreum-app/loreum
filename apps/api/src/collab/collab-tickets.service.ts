import { createHmac, randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { AppConfig } from "../config/app.config";
import { SharedRedis } from "../redis/shared-redis";
import type { CollabSession } from "./collab-access";
import { JoinRefused, type Room, roomName } from "./room";

export const TICKET_TTL_SECONDS = 60;
const AUDIENCE = "collab";

/**
 * What a ticket says: this session may join this room. Whether the person may
 * type is decided when they join, so it is not part of the ticket.
 */
export interface TicketClaims extends CollabSession {
  room: Room;
  /** The epoch that the text's document had; null for every other room. */
  epoch: string | null;
}

/**
 * Signs the tickets that people join rooms with, and accepts each one once.
 * A socket can't use the session cookie itself: validating a session can
 * rotate its token, and a socket has no dependable way to store the new one.
 */
@Injectable()
export class CollabTickets {
  private readonly jwt = new JwtService({});
  /**
   * Derived, so that a ticket is never accepted as a session token, which is
   * signed with the secret itself, nor the reverse.
   */
  private readonly key: string;

  constructor(
    config: AppConfig,
    private readonly redis: SharedRedis,
  ) {
    this.key = createHmac("sha256", config.jwt.secret)
      .update("collab-ticket")
      .digest("hex");
  }

  issue(claims: TicketClaims): string {
    return this.jwt.sign(claims, {
      secret: this.key,
      algorithm: "HS256",
      audience: AUDIENCE,
      expiresIn: TICKET_TTL_SECONDS,
      jwtid: randomUUID(),
    });
  }

  /**
   * The claims of an unused ticket for the room `name`; refuses any other.
   * Without Redis a ticket can't be marked as used, so none is accepted.
   */
  async redeem(ticket: string, name: string): Promise<TicketClaims> {
    let claims: TicketClaims & { jti: string };
    try {
      claims = this.jwt.verify(ticket, {
        secret: this.key,
        algorithms: ["HS256"],
        audience: AUDIENCE,
      });
    } catch {
      throw new JoinRefused("ticket");
    }
    if (roomName(claims.room) !== name) throw new JoinRefused("ticket");
    let first: "OK" | null;
    try {
      first = await this.redis.set(
        `collab:ticket:${claims.jti}`,
        "1",
        "EX",
        TICKET_TTL_SECONDS * 2,
        "NX",
      );
    } catch {
      throw new JoinRefused("unavailable");
    }
    if (first !== "OK") throw new JoinRefused("ticket");
    return claims;
  }
}
