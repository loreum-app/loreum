import { Global, Injectable, Module } from "@nestjs/common";
import { CollabBus } from "./collab-bus";

/**
 * Whose access may have changed: everyone in one world, everyone in all of an
 * owner's worlds, or one person everywhere they are signed in.
 */
export type AccessChange =
  { projectId: string } | { ownerId: string } | { userId: string };

/** What a process hears: a change, or that it may have missed some. */
export type AccessAnnouncement = AccessChange | "missed";

/**
 * Announces that someone's access to a world may have changed, so that every
 * API process checks the sockets concerned at once and closes those that lost
 * it. Call it after the change is committed, from every place that removes a
 * member, changes a role or a status, makes a world read-only, ends a
 * session, or deletes a world. Announcing a change that took nothing away is
 * harmless. Without the announcement the periodic check finds the change
 * within 30 seconds (see CollabGateway).
 */
@Injectable()
export class AccessChanges {
  constructor(private readonly bus: CollabBus) {}

  /** Never throws. */
  publish(change: AccessChange): Promise<void> {
    return this.bus.publish("access-changed", change);
  }
}

// Global: sign-in, billing, members, and projects all announce changes.
@Global()
@Module({
  providers: [CollabBus, AccessChanges],
  exports: [CollabBus, AccessChanges],
})
export class AccessChangesModule {}
