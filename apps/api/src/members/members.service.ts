import { randomUUID } from "crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type {
  AcceptedInvite,
  CreatedInvite,
  InvitePreview,
  InviteState,
  MemberCharacter,
  MyWorldMembership,
  SharedWorld,
  WorldInviteView,
  WorldMembersResponse,
  WorldMemberView,
} from "@loreum/types";
import type { Prisma, WorldKind } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import {
  EntitlementsService,
  type MemberAllowance,
} from "../billing/entitlements.service";
import {
  lockAccount,
  type OpenedMemberNotice,
  PlanLimitsService,
} from "../billing/plan-limits.service";
import { AccessChanges } from "../collab/access-changes";
import { Clock } from "../common/clock";
import { AppConfig } from "../config/app.config";
import { ApiKeysService } from "../api-keys/api-keys.service";
import { ConnectionsService } from "../oauth/connections.service";
import { hashSecret } from "../oauth/tokens";
import { PrismaService } from "../prisma/prisma.service";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import { VisibilityVersions } from "../world-access/visibility-versions";
import {
  memberStatusInEffect,
  type WorldViewer,
} from "../world-access/world-viewer";
import type { CreateInviteDto } from "./dto/create-invite.dto";
import type {
  UpdateMemberAbilitiesDto,
  UpdateMemberDto,
} from "./dto/update-member.dto";
import {
  enabledOAuthProviders,
  OAUTH_PROVIDER_NAMES,
} from "../auth/oauth/providers";
import { addressLimitKey } from "../auth/services/email-code-limits";
import { InviteCodes } from "./invite-codes";
import {
  inviteCodeEmail,
  inviteEmail,
  inviteSendKeyPrefix,
  newInviteSendKey,
} from "./invite-email";
import { inviteToken } from "./invite-token";
import { abilitiesOf, displayName } from "./member-abilities";
import { roleLabel, withArticle } from "./member-labels";
import { sameText } from "../common/utils/same-text";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The switches of a player who joins, the columns' own defaults. */
const DEFAULT_ABILITIES = {
  canComment: true,
  canPartyNotes: true,
  canConnectAi: false,
};

/**
 * Invite emails one account may have Loreum send in a day, counting
 * resends. A table of about ten people, with a few resends and corrected
 * addresses, fits well inside it.
 */
export const INVITE_EMAILS_PER_ACCOUNT_PER_DAY = 30;
/** Invite emails one address may receive in a day, from anyone. */
export const INVITE_EMAILS_PER_ADDRESS_PER_DAY = 3;
const INVITE_EMAIL_THROTTLER = "invite-emails";

const PERSON_SELECT = {
  id: true,
  name: true,
  username: true,
  email: true,
  avatarUrl: true,
} as const;

const CHARACTER_SELECT = { id: true, slug: true, name: true } as const;

const MEMBER_INCLUDE = {
  user: { select: PERSON_SELECT },
  characters: {
    select: { entity: { select: CHARACTER_SELECT } },
    orderBy: { entity: { name: "asc" } },
  },
} satisfies Prisma.WorldMemberInclude;

type MemberRow = Prisma.WorldMemberGetPayload<{
  include: typeof MEMBER_INCLUDE;
}>;

const INVITE_INCLUDE = {
  character: { select: CHARACTER_SELECT },
  createdBy: { select: { name: true, username: true } },
} satisfies Prisma.WorldInviteInclude;

type InviteRow = Prisma.WorldInviteGetPayload<{
  include: typeof INVITE_INCLUDE;
}>;

const ROLE_ORDER = { OWNER: 0, AUTHOR: 1, PLAYER: 2 } as const;

/**
 * World members, invite links, and character assignments. Membership is not
 * world data, so none of this goes through the audit ledger. Every change
 * that can add an Author/GM or a player runs under the owner's account lock
 * (lockAccount) and checks the owner's plan inside the same transaction.
 */
@Injectable()
export class MembersService {
  constructor(
    private prisma: PrismaService,
    private entitlements: EntitlementsService,
    private planLimits: PlanLimitsService,
    private config: AppConfig,
    private clock: Clock,
    private events: EventEmitter2,
    private limits: RedisThrottlerStorage,
    private codes: InviteCodes,
    private visibilityVersions: VisibilityVersions,
    private accessChanges: AccessChanges,
    private apiKeys: ApiKeysService,
    private connections: ConnectionsService,
  ) {}

  /** The members page: everyone in the world, live invites, and the plan's limits. */
  async list(viewer: WorldViewer): Promise<WorldMembersResponse> {
    const { project } = viewer;
    const [owner, rows, invites, allowance, limits] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: project.ownerId },
        select: PERSON_SELECT,
      }),
      this.prisma.worldMember.findMany({
        where: { projectId: project.id, status: { not: "REMOVED" } },
        include: MEMBER_INCLUDE,
        orderBy: { createdAt: "asc" },
      }),
      viewer.isAdmin ? this.liveInvites(project.id) : Promise.resolve([]),
      // Counted for everyone who manages members; only the owner gets the plan.
      viewer.isAdmin
        ? this.entitlements.memberAllowance(
            this.prisma,
            project.ownerId,
            project.id,
          )
        : Promise.resolve(null),
      // The people who manage members see who stays active; only the owner
      // chooses (keep).
      viewer.isAdmin
        ? this.planLimits.worldMemberLimits(project.ownerId, project.id)
        : Promise.resolve(null),
    ]);
    const showEmail = viewer.isAdmin;
    const isOwner = viewer.role === "OWNER";
    const billingEnabled = this.config.billing.enabled;
    const ownerView: WorldMemberView = {
      id: null,
      userId: owner.id,
      name: displayName(owner),
      username: owner.username,
      email: showEmail ? owner.email : null,
      avatarUrl: owner.avatarUrl,
      role: "OWNER",
      isAdmin: true,
      usesSeat: isOwner ? true : null,
      status: "ACTIVE",
      characters: [],
      abilities: { comment: true, partyNotes: true, connectAi: true },
      joinedAt: project.createdAt.toISOString(),
      overLimit: null,
    };
    const members = [
      ownerView,
      ...rows.map((row) => ({
        ...memberView(row, { email: showEmail, seat: isOwner }, billingEnabled),
        overLimit: limits?.members.get(row.id) ?? null,
      })),
    ].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]);

    return {
      world: { slug: project.slug, name: project.name, kind: project.kind },
      viewer: {
        userId: viewer.principal.userId,
        role: viewer.role,
        isAdmin: viewer.isAdmin,
      },
      members,
      invites: await this.inviteViews(viewer, invites),
      allowance: isOwner ? allowance : null,
      playerPlaces: allowance?.players ?? null,
      limitNotice: limits && {
        readOnlyAfter: limits.readOnlyAfter.toISOString(),
        passed: this.clock.now() >= limits.readOnlyAfter,
        authors: limits.authors && {
          limit: limits.authors.limit,
          count: limits.authors.count,
        },
        players: limits.players && {
          limit: limits.players.limit,
          count: limits.players.count,
        },
      },
    };
  }

  /**
   * Chooses whether a member stays active while the owner's plan doesn't
   * cover everyone; the route is the owner's alone. Returns the page again,
   * since the choice moves who else stays.
   */
  async keep(
    viewer: WorldViewer,
    memberId: string,
    kept: boolean,
  ): Promise<WorldMembersResponse> {
    const { project } = viewer;
    await this.planLimits.keepMember(
      project.ownerId,
      project.id,
      memberId,
      kept,
    );
    return this.list(viewer);
  }

  /** The viewer's own membership, for a player's home page. */
  async me(viewer: WorldViewer): Promise<MyWorldMembership> {
    const { project } = viewer;
    const [owner, abilities, assignments] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: project.ownerId },
        select: PERSON_SELECT,
      }),
      abilitiesOf(this.prisma, this.entitlements, viewer),
      viewer.member
        ? this.prisma.characterAssignment.findMany({
            where: { memberId: viewer.member.id },
            select: { entity: { select: CHARACTER_SELECT } },
            orderBy: { entity: { name: "asc" } },
          })
        : Promise.resolve([]),
    ]);
    return {
      world: {
        slug: project.slug,
        name: project.name,
        description: project.description,
        kind: project.kind,
        theme: project.theme,
        ownerName: displayName(owner),
      },
      role: viewer.role,
      isAdmin: viewer.isAdmin,
      status: viewer.member?.status ?? "ACTIVE",
      characters: assignments.map((a) => a.entity),
      viewingAs: viewer.viewingAs && {
        memberId: viewer.viewingAs.memberId,
        name: displayName(
          (
            await this.prisma.worldMember.findUniqueOrThrow({
              where: { id: viewer.viewingAs.memberId },
              select: { user: { select: PERSON_SELECT } },
            })
          ).user,
        ),
      },
      abilities: {
        comment: abilities.comment,
        partyNotes: abilities.partyNotes,
        connectAi: abilities.connectAi,
      },
    };
  }

  /** Worlds the user belongs to without owning them. */
  async sharedWorlds(userId: string): Promise<SharedWorld[]> {
    const rows = await this.prisma.worldMember.findMany({
      where: { userId, status: { not: "REMOVED" } },
      select: {
        role: true,
        isAdmin: true,
        status: true,
        statusReason: true,
        project: {
          select: {
            id: true,
            slug: true,
            name: true,
            description: true,
            kind: true,
            theme: true,
            updatedAt: true,
            readOnlySince: true,
            owner: { select: PERSON_SELECT },
          },
        },
      },
    });
    return rows
      .sort(
        (a, b) => b.project.updatedAt.getTime() - a.project.updatedAt.getTime(),
      )
      .map(({ role, isAdmin, status, statusReason, project }) => {
        const inEffect =
          status === "REMOVED"
            ? "ACTIVE"
            : memberStatusInEffect(
                { status, statusReason },
                this.config.billing.enabled,
              );
        return {
          id: project.id,
          slug: project.slug,
          name: project.name,
          description: project.description,
          kind: project.kind,
          theme: project.theme,
          ownerName: displayName(project.owner),
          role,
          isAdmin: role === "AUTHOR" && isAdmin && inEffect === "ACTIVE",
          status: inEffect,
          worldReadOnly: this.entitlements.isReadOnly(project),
        };
      });
  }

  /**
   * Invites one address, for one use, and emails it the link (see
   * deliverInvite). Admins invite players; only the owner invites
   * Authors/GMs, who take a seat. A live invite to the same address is
   * revoked, and an address already in the world is refused. A player invite
   * holds a place from when it is made. An Author/GM invite needs a free
   * seat, unless its address belongs to someone who has one already, but
   * doesn't hold it: accepting checks again.
   */
  async createInvite(
    viewer: WorldViewer,
    dto: CreateInviteDto,
  ): Promise<CreatedInvite> {
    const { project } = viewer;
    const kind = project.kind;
    if (dto.role === "AUTHOR" && viewer.role !== "OWNER") {
      throw new ForbiddenException(
        `Only the world's owner can invite ${plural(roleLabel(kind, "AUTHOR"))}.`,
      );
    }
    if (dto.role === "AUTHOR" && dto.characterId) {
      throw new BadRequestException(
        `${plural(roleLabel(kind, "AUTHOR"))} edit every character; only a ${roleLabel(kind, "PLAYER")} invite can come with one.`,
      );
    }
    const email = dto.email;
    // Chosen here, since the link is worked out from it.
    const id = randomUUID();

    const invite = await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, project.ownerId);
      if (dto.characterId) {
        await this.assertCharacters(tx, project.id, [dto.characterId]);
      }
      await this.assertNotInWorld(tx, project, email);
      // One live invite per address: a new one replaces the old, and the
      // place the old one held is free for it.
      await tx.worldInvite.updateMany({
        where: {
          projectId: project.id,
          email,
          revokedAt: null,
          ...(viewer.role !== "OWNER" && { role: "PLAYER" }),
        },
        data: { revokedAt: this.clock.now() },
      });
      const allowance = await this.entitlements.memberAllowance(
        tx,
        project.ownerId,
        project.id,
      );
      if (dto.role === "AUTHOR") {
        assertPlanIncludesAuthors(allowance, kind);
        if (
          !(await this.entitlements.holdsSeat(tx, project.ownerId, { email }))
        ) {
          assertAuthorSeat(allowance, kind);
        }
      } else {
        const { used, held, limit } = allowance.players;
        if (limit !== null && used + held + 1 > limit) {
          throw new ForbiddenException(
            `${project.name} has no free ${roleLabel(kind, "PLAYER").toLowerCase()} places. Revoke an invite or remove someone first.`,
          );
        }
      }
      const sends = this.config.mail.userEmailEnabled;
      if (sends) await this.reserveInviteEmail(viewer.principal.userId, email);
      return tx.worldInvite.create({
        data: {
          id,
          projectId: project.id,
          role: dto.role,
          isAdmin: dto.role === "AUTHOR" ? (dto.isAdmin ?? true) : false,
          tokenHash: hashSecret(this.tokenFor(id)),
          characterId: dto.characterId ?? null,
          email,
          maxUses: 1,
          expiresAt: new Date(
            this.clock.now().getTime() + dto.expiresInDays * DAY_MS,
          ),
          createdById: viewer.principal.userId,
        },
        include: INVITE_INCLUDE,
      });
    });
    // Only after the invite is committed, so an email never names a link
    // that doesn't exist.
    return this.deliverInvite(invite, project);
  }

  /**
   * Emails a live invite's link to its address again. The link stays the
   * same, unless the server's secret changed since it was made: then the
   * invite gets the link the current secret gives.
   */
  async resendInvite(
    viewer: WorldViewer,
    inviteId: string,
  ): Promise<CreatedInvite> {
    const { project } = viewer;
    const invite = await this.prisma.$transaction(async (tx) => {
      // Under the lock accept takes, so an accepted invite isn't sent again.
      await lockAccount(tx, project.ownerId);
      const current = await tx.worldInvite.findFirst({
        where: { id: inviteId, projectId: project.id },
      });
      if (
        !current ||
        this.inviteState(current) !== "open" ||
        current.email === null
      ) {
        throw new NotFoundException("Invite not found");
      }
      if (current.role === "AUTHOR" && viewer.role !== "OWNER") {
        throw new ForbiddenException(
          `Only the world's owner can change ${withArticle(roleLabel(project.kind, "AUTHOR"))} invite.`,
        );
      }
      if (this.config.mail.userEmailEnabled) {
        await this.reserveInviteEmail(viewer.principal.userId, current.email);
      }
      return tx.worldInvite.update({
        where: { id: current.id },
        data: { tokenHash: hashSecret(this.tokenFor(current.id)) },
        include: INVITE_INCLUDE,
      });
    });
    return this.deliverInvite(invite, project);
  }

  /** Stops a link working. Only the owner revokes an Author/GM link. */
  async revokeInvite(viewer: WorldViewer, inviteId: string): Promise<void> {
    const { project } = viewer;
    await this.prisma.$transaction(async (tx) => {
      // Under the lock accept takes, so a revoke that succeeds comes before
      // any acceptance, which then finds the invite revoked.
      await lockAccount(tx, project.ownerId);
      const invite = await tx.worldInvite.findFirst({
        where: { id: inviteId, projectId: project.id },
        select: { id: true, role: true, revokedAt: true, uses: true },
      });
      if (!invite) throw new NotFoundException("Invite not found");
      if (invite.role === "AUTHOR" && viewer.role !== "OWNER") {
        throw new ForbiddenException(
          `Only the world's owner can revoke ${withArticle(roleLabel(project.kind, "AUTHOR"))} invite.`,
        );
      }
      if (invite.uses > 0) {
        throw new ConflictException(
          "This invite was already accepted. Remove the member instead.",
        );
      }
      if (invite.revokedAt) return;
      await tx.worldInvite.update({
        where: { id: invite.id },
        data: { revokedAt: this.clock.now() },
      });
    });
  }

  /**
   * What the invite page shows before someone accepts. `viewer` is the
   * signed-in, verified account, if any. Anyone holding the link can read
   * this, so it shows the invited address only masked, and once the invite no
   * longer works it says only why, except to someone who belongs to the world.
   */
  async preview(
    token: string,
    viewer: { id: string; email: string } | null,
  ): Promise<InvitePreview> {
    const invite = await this.prisma.worldInvite.findUnique({
      where: { tokenHash: hashSecret(token) },
      include: {
        ...INVITE_INCLUDE,
        project: {
          select: { name: true, kind: true, slug: true, ownerId: true },
        },
      },
    });
    if (!invite) throw new NotFoundException("This invite link doesn't exist.");
    const { name, kind, slug, ownerId } = invite.project;
    const belongs =
      viewer !== null &&
      (viewer.id === ownerId ||
        (await this.prisma.worldMember.count({
          where: {
            projectId: invite.projectId,
            userId: viewer.id,
            status: { not: "REMOVED" },
          },
        })) > 0);
    const state = this.inviteState(invite);
    if (state !== "open" && !belongs) return { state };
    return {
      world: { name, kind },
      role: invite.role,
      isAdmin: invite.isAdmin,
      invitedBy: displayName(invite.createdBy),
      character: invite.character ? { name: invite.character.name } : null,
      state,
      emailLock: invite.email
        ? {
            hint: maskEmail(invite.email),
            matchesYou: viewer ? sameEmail(viewer.email, invite.email) : null,
            canEmailCode: this.config.mail.userEmailEnabled,
            codeSent:
              viewer !== null &&
              (await this.codes.pending(invite.id, viewer.id)),
          }
        : null,
      yourWorldSlug: belongs ? slug : null,
    };
  }

  /**
   * Joins the signed-in user to the invite's world. A member who was removed
   * comes back with the invite's role. Refused, without using up the link,
   * when the link no longer works, the account's address isn't verified, it
   * isn't the invited one and `code` isn't the code emailed there
   * (sendInviteCode), the user already belongs to the world, or the owner's
   * plan has no seat or place for them.
   */
  async accept(
    token: string,
    userId: string,
    code?: string,
  ): Promise<AcceptedInvite> {
    const tokenHash = hashSecret(token);
    const found = await this.prisma.worldInvite.findUnique({
      where: { tokenHash },
      include: { project: { select: { ownerId: true } } },
    });
    if (!found) throw new NotFoundException("This invite link doesn't exist.");
    const ownerId = found.project.ownerId;
    let codeHash: string | null = null;
    if (code !== undefined) {
      // Before the code, so a closed invite is named as the reason.
      this.assertOpen(found);
      codeHash = await this.codes.check(found.id, userId, code);
    }

    const { accepted, opened } = await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, ownerId);
      // Read again under the lock, so the use count is the latest committed.
      const invite = await tx.worldInvite.findUniqueOrThrow({
        where: { tokenHash },
        include: {
          project: {
            select: {
              id: true,
              slug: true,
              name: true,
              ownerId: true,
              kind: true,
            },
          },
          character: { select: { id: true, type: true } },
        },
      });
      const { project } = invite;
      this.assertOpen(invite);
      if (project.ownerId === userId) {
        throw new ConflictException(`You own ${project.name}.`);
      }
      // Checked under the lock, against the address the account has now.
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true, emailVerified: true },
      });
      if (!user.emailVerified) {
        throw new ForbiddenException(
          "Verify your email address, then accept the invite.",
        );
      }
      if (codeHash !== null) {
        await this.codes.consume(tx, invite.id, userId, codeHash);
      } else if (!sameEmail(user.email, invite.email)) {
        throw new ForbiddenException(
          `This invite is for ${maskEmail(invite.email)}. Enter the code emailed to that address, or sign in with the Loreum account that uses it.`,
        );
      }
      const existing = await this.lockMembership(tx, project.id, userId);
      if (existing && existing.status !== "REMOVED") {
        throw new ConflictException(
          `You're already a member of ${project.name}.`,
        );
      }

      const allowance = await this.entitlements.memberAllowance(
        tx,
        project.ownerId,
        project.id,
      );
      if (invite.role === "AUTHOR") {
        // Checked for someone who has a seat too, so a link made on a
        // complimentary Team plan stops working when the plan ends.
        assertTeamPlanAvailable(allowance, project.kind);
        if (
          !(await this.entitlements.holdsSeat(tx, project.ownerId, { userId }))
        ) {
          assertAuthorSeat(allowance, project.kind);
        }
      } else {
        // The link held this place since it was made, so only the members
        // themselves count against the limit here.
        assertPlayerPlace(allowance, project.kind, project.name, 0);
      }

      const joined = {
        role: invite.role,
        status: "ACTIVE" as const,
        statusReason: null,
        isAdmin: invite.role === "AUTHOR" && invite.isAdmin,
        invitedById: invite.createdById,
        inviteId: invite.id,
        removedAt: null,
        // Like a world made while billing is off, a player who joins then
        // stays outside the plan's limits. An Author/GM always takes a seat.
        grandfathered: invite.role === "PLAYER" && !this.config.billing.enabled,
        // A returning member starts without an earlier notice's choice.
        keptOverLimit: false,
      };
      // Ended again for a member whose membership ended in a release that
      // kept their keys and AI apps, or who was making one as it ended.
      if (existing) await this.endCredentials(tx, project.id, userId);
      const member = existing
        ? await tx.worldMember.update({
            where: { id: existing.id },
            data: {
              ...joined,
              ...DEFAULT_ABILITIES,
              // Undoing a change from before this doesn't bring back what
              // they knew then; see restorableGrants.
              rejoinedAt: this.clock.now(),
            },
          })
        : await tx.worldMember.create({
            data: { projectId: project.id, userId, ...joined },
          });

      const claimed = await tx.worldInvite.updateMany({
        where: {
          id: invite.id,
          tokenHash,
          uses: { lt: invite.maxUses },
          revokedAt: null,
          expiresAt: { gt: this.clock.now() },
        },
        data: { uses: { increment: 1 } },
      });
      if (claimed.count !== 1) {
        // The lock makes this unreachable; refuse rather than overfill or
        // join through a link that was revoked or replaced.
        throw new GoneException(GONE_MESSAGES.used_up);
      }

      if (invite.role === "PLAYER" && invite.character?.type === "CHARACTER") {
        await tx.characterAssignment.createMany({
          data: [
            {
              projectId: project.id,
              entityId: invite.character.id,
              memberId: member.id,
            },
          ],
          skipDuplicates: true,
        });
      }
      // An Author/GM who already holds a seat joins without a check, so the
      // plan may now cover fewer people than the account has.
      const opened = await this.planLimits.settleMembers(tx, ownerId);
      return {
        accepted: { projectSlug: project.slug, role: invite.role },
        opened,
      };
    });
    await this.accessChanges.publish({ ownerId });
    await this.notifyIfOpened(ownerId, opened);
    return accepted;
  }

  /**
   * Emails a code to the invited address that lets the signed-in account,
   * whose own address is another one, accept the invite. Whoever enters it
   * reads the invited address's mail, so a forwarded link alone still
   * admits nobody. The account's own address doesn't change.
   */
  async sendInviteCode(token: string, userId: string): Promise<void> {
    if (!this.config.mail.userEmailEnabled) {
      throw new ServiceUnavailableException(
        "This server doesn't send email. Sign in with the account that uses the invited address.",
      );
    }
    const tokenHash = hashSecret(token);
    const found = await this.prisma.worldInvite.findUnique({
      where: { tokenHash },
      select: { project: { select: { ownerId: true } } },
    });
    if (!found) throw new NotFoundException("This invite link doesn't exist.");

    const message = await this.prisma.$transaction(async (tx) => {
      // Under the lock revoking and accepting take, so no code is made for
      // an invite that has just closed, and sends are counted one by one.
      await lockAccount(tx, found.project.ownerId);
      const invite = await tx.worldInvite.findUnique({
        where: { tokenHash },
        include: {
          project: { select: { id: true, name: true, ownerId: true } },
        },
      });
      if (!invite) {
        throw new NotFoundException("This invite link doesn't exist.");
      }
      const { project } = invite;
      this.assertOpen(invite);
      if (project.ownerId === userId) {
        throw new ConflictException(`You own ${project.name}.`);
      }
      const existing = await this.lockMembership(tx, project.id, userId);
      if (existing && existing.status !== "REMOVED") {
        throw new ConflictException(
          `You're already a member of ${project.name}.`,
        );
      }
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true, emailVerified: true },
      });
      if (!user.emailVerified) {
        throw new ForbiddenException(
          "Verify your email address, then accept the invite.",
        );
      }
      if (sameEmail(user.email, invite.email)) {
        throw new ConflictException(
          "This invite is for your address, so you can join without a code.",
        );
      }
      const { code, sentAt } = await this.codes.create(tx, invite, userId);
      return inviteCodeEmail({
        // One email per code, however often the job is tried.
        sendKey: `${invite.id}:${userId}:${sentAt.toISOString()}`,
        to: invite.email,
        worldName: project.name,
        code,
      });
    });
    this.events.emit("email.send", message);
  }

  /**
   * Changes a member's role or admin rights; the route is the owner's alone.
   * Making a player an Author/GM needs a free seat; making an Author/GM a
   * player needs a free player place. Characters stay assigned either way.
   */
  async update(
    viewer: WorldViewer,
    memberId: string,
    dto: UpdateMemberDto,
  ): Promise<WorldMemberView> {
    const { project } = viewer;
    const kind = project.kind;
    const { view, opened } = await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, project.ownerId);
      const member = await this.findMember(tx, project.id, memberId);
      const role = dto.role ?? member.role;
      if (dto.isAdmin !== undefined && role !== "AUTHOR") {
        throw new BadRequestException(
          `Only ${plural(roleLabel(kind, "AUTHOR"))} have admin rights.`,
        );
      }
      if (role !== member.role) {
        const allowance = await this.entitlements.memberAllowance(
          tx,
          project.ownerId,
          project.id,
        );
        if (role === "AUTHOR") {
          assertTeamPlanAvailable(allowance, kind);
          if (
            !(await this.entitlements.holdsSeat(tx, project.ownerId, {
              userId: member.userId,
            }))
          ) {
            assertAuthorSeat(allowance, kind);
          }
        } else {
          // No link holds a place for them, so places that links hold count.
          assertPlayerPlace(
            allowance,
            kind,
            project.name,
            allowance.players.held,
          );
        }
      }
      await tx.worldMember.update({
        where: { id: member.id },
        data: {
          role,
          // A new role is counted, as if they joined in it today.
          ...(role !== member.role && { grandfathered: false }),
          // A new Author/GM gets admin rights unless the owner says otherwise;
          // players never have them.
          isAdmin:
            role === "PLAYER"
              ? false
              : (dto.isAdmin ?? (role !== member.role ? true : member.isAdmin)),
        },
      });
      // A new role frees a seat or a place, which a member the plan made
      // read-only takes first.
      const opened =
        role !== member.role
          ? await this.planLimits.settleMembers(tx, project.ownerId)
          : null;
      const updated = await tx.worldMember.findUniqueOrThrow({
        where: { id: member.id },
        include: MEMBER_INCLUDE,
      });
      return {
        view: memberView(
          updated,
          { email: true, seat: true },
          this.config.billing.enabled,
        ),
        opened,
      };
    });
    await this.accessChanges.publish({ ownerId: project.ownerId });
    await this.notifyIfOpened(project.ownerId, opened);
    return view;
  }

  /**
   * Turns a player's abilities on or off: commenting, writing party and
   * session notes, and connecting AI apps. Managing players is an admin's
   * job. What the player already wrote stays. Their API keys and AI
   * connections stay too, but stop working while connectAi is off, because
   * every request checks the member's live grant (see canConnectMcp).
   */
  async updateAbilities(
    viewer: WorldViewer,
    memberId: string,
    dto: UpdateMemberAbilitiesDto,
  ): Promise<WorldMemberView> {
    const { project } = viewer;
    return this.prisma.$transaction(async (tx) => {
      const member = await this.findMember(tx, project.id, memberId);
      if (member.role !== "PLAYER") {
        throw new BadRequestException(
          `Only ${plural(roleLabel(project.kind, "PLAYER")).toLowerCase()} have abilities to switch.`,
        );
      }
      const updated = await tx.worldMember.update({
        where: { id: member.id },
        data: {
          ...(dto.comment !== undefined && { canComment: dto.comment }),
          ...(dto.partyNotes !== undefined && {
            canPartyNotes: dto.partyNotes,
          }),
          ...(dto.connectAi !== undefined && {
            canConnectAi: dto.connectAi,
          }),
        },
        include: MEMBER_INCLUDE,
      });
      return memberView(
        updated,
        { email: true, seat: viewer.role === "OWNER" },
        this.config.billing.enabled,
      );
    });
  }

  /**
   * Removes a member. Admins remove players; only the owner removes an
   * Author/GM, including one with admin rights.
   */
  async remove(viewer: WorldViewer, memberId: string): Promise<void> {
    await this.endMembership(viewer.project, async (tx) => {
      const member = await this.findMember(tx, viewer.project.id, memberId);
      if (member.role === "AUTHOR" && viewer.role !== "OWNER") {
        throw new ForbiddenException(
          `Only the world's owner can remove ${withArticle(roleLabel(viewer.project.kind, "AUTHOR"))}.`,
        );
      }
      return member;
    });
  }

  /** Ends the caller's own membership. The owner can only delete the world. */
  async leave(viewer: WorldViewer): Promise<void> {
    const { project, principal } = viewer;
    if (viewer.role === "OWNER") {
      throw new ForbiddenException(
        `You own ${project.name}, so you can't leave it.`,
      );
    }
    await this.endMembership(project, async (tx) => {
      const member = await this.lockMembership(
        tx,
        project.id,
        principal.userId,
      );
      if (!member || member.status === "REMOVED") {
        throw new NotFoundException("Member not found");
      }
      return member;
    });
  }

  /**
   * Ends the membership that `find` returns, locked. Their characters stay
   * in the world with no player, and their history stays theirs. The row is
   * kept as REMOVED so an invite can bring them back; what they knew
   * themselves, rather than through a character, is forgotten. Their API
   * keys and AI apps for the world end for good: whoever comes back makes
   * new ones, once an admin lets them.
   */
  private async endMembership(
    project: { id: string; ownerId: string },
    find: (tx: Tx) => Promise<{ id: string; userId: string }>,
  ): Promise<void> {
    const opened = await this.prisma.$transaction(async (tx) => {
      await lockAccount(tx, project.ownerId);
      const member = await find(tx);
      await tx.characterAssignment.deleteMany({
        where: { memberId: member.id },
      });
      await tx.knowledgeGrant.deleteMany({ where: { memberId: member.id } });
      await this.endCredentials(tx, project.id, member.userId);
      await tx.worldMember.update({
        where: { id: member.id },
        data: {
          status: "REMOVED",
          statusReason: null,
          keptOverLimit: false,
          removedAt: this.clock.now(),
        },
      });
      // The freed seat or place goes to a member the plan made read-only.
      return this.planLimits.settleMembers(tx, project.ownerId);
    });
    await this.visibilityVersions.changed(project.id);
    await this.accessChanges.publish({ ownerId: project.ownerId });
    await this.notifyIfOpened(project.ownerId, opened);
  }

  /** Ends the API keys and AI apps a person has for a world. */
  private async endCredentials(
    tx: Tx,
    projectId: string,
    userId: string,
  ): Promise<void> {
    await this.apiKeys.revokeAllOf({ projectId, userId }, tx);
    await this.connections.revokeAllOf({ projectId, userId }, tx);
  }

  /**
   * Emails the member notice when a change opened it, which happens only
   * when the plan changed and nothing reconciled the account since.
   */
  private async notifyIfOpened(
    ownerId: string,
    opened: OpenedMemberNotice | null,
  ): Promise<void> {
    if (opened) await this.planLimits.sendMembersNotice(ownerId, opened);
  }

  /**
   * Sets the characters a player plays, replacing the current set. A
   * character may have several players.
   */
  async setCharacters(
    viewer: WorldViewer,
    memberId: string,
    entityIds: string[],
  ): Promise<WorldMemberView> {
    const { project } = viewer;
    const ids = [...new Set(entityIds)];
    return this.prisma.$transaction(async (tx) => {
      const member = await this.findMember(tx, project.id, memberId);
      if (member.role !== "PLAYER") {
        throw new BadRequestException(
          `${plural(roleLabel(project.kind, "AUTHOR"))} edit every character; assign characters to ${plural(roleLabel(project.kind, "PLAYER")).toLowerCase()}.`,
        );
      }
      await this.assertCharacters(tx, project.id, ids);
      await tx.characterAssignment.deleteMany({
        where: { memberId: member.id, entityId: { notIn: ids } },
      });
      await tx.characterAssignment.createMany({
        data: ids.map((entityId) => ({
          projectId: project.id,
          entityId,
          memberId: member.id,
        })),
        skipDuplicates: true,
      });
      const updated = await tx.worldMember.findUniqueOrThrow({
        where: { id: member.id },
        include: MEMBER_INCLUDE,
      });
      return memberView(
        updated,
        { email: viewer.isAdmin, seat: viewer.role === "OWNER" },
        this.config.billing.enabled,
      );
    });
  }

  private inviteState(invite: {
    revokedAt: Date | null;
    expiresAt: Date;
    uses: number;
    maxUses: number;
    email: string | null;
  }): InviteState {
    if (invite.revokedAt) return "revoked";
    // Made before every invite named an address.
    if (invite.email === null) return "outdated";
    if (invite.uses >= invite.maxUses) return "used_up";
    if (invite.expiresAt <= this.clock.now()) return "expired";
    return "open";
  }

  /** Refuses an invite that no longer works. An open invite names an address. */
  private assertOpen<T extends Parameters<MembersService["inviteState"]>[0]>(
    invite: T,
  ): asserts invite is T & { email: string } {
    const state = this.inviteState(invite);
    if (state !== "open") throw new GoneException(GONE_MESSAGES[state]);
  }

  private liveInvites(projectId: string): Promise<InviteRow[]> {
    return this.prisma.worldInvite
      .findMany({
        where: {
          projectId,
          revokedAt: null,
          expiresAt: { gt: this.clock.now() },
        },
        include: INVITE_INCLUDE,
        orderBy: { createdAt: "asc" },
      })
      .then((rows) => rows.filter((row) => row.uses < row.maxUses));
  }

  private tokenFor(inviteId: string): string {
    return inviteToken(this.config.jwt.secret, inviteId);
  }

  private inviteUrl(inviteId: string): string {
    return `${this.config.webUrl}/invite/${this.tokenFor(inviteId)}`;
  }

  /**
   * An invite's link, for someone who may manage the invite. Null for an
   * invite whose link was made with another secret, until it is resent.
   */
  private linkFor(viewer: WorldViewer, invite: InviteRow): string | null {
    if (invite.role === "AUTHOR" && viewer.role !== "OWNER") return null;
    if (invite.email === null) return null;
    return invite.tokenHash === hashSecret(this.tokenFor(invite.id))
      ? this.inviteUrl(invite.id)
      : null;
  }

  /**
   * Emails a committed invite's link to its address when the server sends
   * email to users (USER_EMAIL_ENABLED), and returns the link.
   * The email job carries the link in its text, as the verification code's
   * does; the job is removed once sent (EMAIL_JOB_OPTIONS), and
   * outbound_emails records only the subject and the send key.
   */
  private deliverInvite(
    invite: InviteRow,
    project: { name: string; kind: WorldKind },
  ): CreatedInvite {
    const url = this.inviteUrl(invite.id);
    const emailSent = this.config.mail.userEmailEnabled;
    if (emailSent) {
      this.events.emit(
        "email.send",
        inviteEmail({
          sendKey: newInviteSendKey(invite),
          to: invite.email!,
          inviterName: displayName(invite.createdBy),
          worldName: project.name,
          worldKind: project.kind,
          role: invite.role,
          url,
          expiresAt: invite.expiresAt,
          signInProviders: enabledOAuthProviders(this.config).map(
            (provider) => OAUTH_PROVIDER_NAMES[provider],
          ),
        }),
      );
    }
    return { invite: inviteView(invite, url, false), url, emailSent };
  }

  /**
   * Counts one invite email against the sender's and the address's daily
   * limits, in one atomic step each in the rate limiter's storage, so
   * parallel invites can't pass them together. Like the request limits, the
   * count allows everything while Redis is unavailable.
   */
  private async reserveInviteEmail(
    senderId: string,
    email: string,
  ): Promise<void> {
    const sender = await this.limits.reserve(
      `account:${senderId}`,
      1,
      DAY_MS,
      INVITE_EMAILS_PER_ACCOUNT_PER_DAY,
      INVITE_EMAIL_THROTTLER,
    );
    if (!sender) {
      throw new HttpException(
        `You can send ${INVITE_EMAILS_PER_ACCOUNT_PER_DAY} invite emails a day. Try again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const address = await this.limits.reserve(
      addressLimitKey(email),
      1,
      DAY_MS,
      INVITE_EMAILS_PER_ADDRESS_PER_DAY,
      INVITE_EMAIL_THROTTLER,
    );
    if (!address) {
      throw new HttpException(
        "This address has had as many invite emails as Loreum sends in a day. Try again tomorrow.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Refuses an invite to the owner's address or to someone already in the
   * world. Admins see members' addresses on the Members page, so this tells
   * them nothing new, and it says nothing about whether an address has a
   * Loreum account.
   */
  private async assertNotInWorld(
    tx: Tx,
    project: { id: string; name: string; ownerId: string },
    email: string,
  ): Promise<void> {
    const owner = await tx.user.findUniqueOrThrow({
      where: { id: project.ownerId },
      select: { email: true },
    });
    const member = await tx.worldMember.findFirst({
      where: {
        projectId: project.id,
        status: { not: "REMOVED" },
        user: { email: sameText(email) },
      },
      select: { id: true },
    });
    if (sameEmail(owner.email, email) || member) {
      throw new ConflictException(
        `${email} already belongs to ${project.name}.`,
      );
    }
  }

  /** Each live invite, with its link and whether its latest email failed to send. */
  private async inviteViews(
    viewer: WorldViewer,
    invites: InviteRow[],
  ): Promise<WorldInviteView[]> {
    if (invites.length === 0) return [];
    const emails = await this.prisma.outboundEmail.findMany({
      where: {
        kind: "WORLD_INVITE",
        OR: invites.map((invite) => ({
          periodKey: { startsWith: inviteSendKeyPrefix(invite.id) },
        })),
      },
      orderBy: { createdAt: "desc" },
      select: { periodKey: true, status: true },
    });
    return invites.map((invite) => {
      const prefix = inviteSendKeyPrefix(invite.id);
      const latest = emails.find((email) =>
        email.periodKey?.startsWith(prefix),
      );
      return inviteView(
        invite,
        this.linkFor(viewer, invite),
        latest?.status === "FAILED",
      );
    });
  }

  /**
   * The member, locked until the transaction ends, so a removal, a role
   * change, and a change of characters on the same member run one at a time
   * and each sees the others' result.
   */
  private async findMember(tx: Tx, projectId: string, memberId: string) {
    await tx.$queryRaw`SELECT 1 FROM "world_members" WHERE "id" = ${memberId} FOR UPDATE`;
    const member = await tx.worldMember.findFirst({
      where: { id: memberId, projectId, status: { not: "REMOVED" } },
      select: { id: true, userId: true, role: true, isAdmin: true },
    });
    if (!member) throw new NotFoundException("Member not found");
    return member;
  }

  /** The user's member row in the world, if any, locked like findMember. */
  private async lockMembership(tx: Tx, projectId: string, userId: string) {
    await tx.$queryRaw`SELECT 1 FROM "world_members" WHERE "projectId" = ${projectId} AND "userId" = ${userId} FOR UPDATE`;
    return tx.worldMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
      select: { id: true, userId: true, status: true },
    });
  }

  /** Refuses ids that are not characters of this world. */
  private async assertCharacters(
    tx: Tx,
    projectId: string,
    ids: string[],
  ): Promise<void> {
    if (ids.length === 0) return;
    const found = await tx.entity.findMany({
      where: { projectId, id: { in: ids }, type: "CHARACTER" },
      select: { id: true },
    });
    const known = new Set(found.map((e) => e.id));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Not a character in this world: ${missing.join(", ")}`,
      );
    }
  }
}

const GONE_MESSAGES: Record<Exclude<InviteState, "open">, string> = {
  expired: "This invite link has expired. Ask for a new one.",
  revoked: "This invite link was revoked. Ask for a new one.",
  used_up: "This invite link has been used. Ask for a new one.",
  outdated: "This invite link no longer works. Ask for a new one.",
};

/**
 * Refuses any new Author/GM when the owner neither has the Team plan nor can
 * buy it, as everyone without a complimentary one while billing is off.
 */
function assertTeamPlanAvailable(
  allowance: MemberAllowance,
  kind: WorldKind,
): void {
  if (!allowance.teamPlanAvailable) {
    throw new ForbiddenException(
      `Other ${plural(roleLabel(kind, "AUTHOR"))} arrive with the Team plan.`,
    );
  }
}

function assertPlanIncludesAuthors(
  allowance: MemberAllowance,
  kind: WorldKind,
): void {
  assertTeamPlanAvailable(allowance, kind);
  if (!allowance.includesAuthors) {
    throw new ForbiddenException(
      `${plural(roleLabel(kind, "AUTHOR"))} need the Team plan. The world's owner can change the plan on their account page.`,
    );
  }
}

/** Refuses a new Author/GM when every seat is taken by another person. */
function assertAuthorSeat(allowance: MemberAllowance, kind: WorldKind): void {
  assertPlanIncludesAuthors(allowance, kind);
  const label = roleLabel(kind, "AUTHOR");
  const { used, total } = allowance.authorSeats;
  if (used >= total) {
    const full =
      total === 0
        ? `The plan has no ${label} seats beyond the owner's.`
        : `${total === 1 ? `The plan's one ${label} seat is` : `All ${total} ${label} seats are`} in use.`;
    throw new ForbiddenException(
      allowance.planSource === "paid"
        ? `${full} The world's owner can add a seat on the Members page.`
        : `${full}${total === 0 ? "" : " Remove someone to free a seat."}`,
    );
  }
}

/**
 * Refuses a new player when the world has no free place. `heldByLinks` is
 * how many places unused invite links hold that this player can't use: all
 * of them for a player who joins without a link, such as a demoted
 * Author/GM, and none for one who joins through a link, whose own place the
 * link has held since it was made.
 */
function assertPlayerPlace(
  allowance: MemberAllowance,
  kind: WorldKind,
  worldName: string,
  heldByLinks: number,
): void {
  const { used, limit } = allowance.players;
  const players = plural(roleLabel(kind, "PLAYER")).toLowerCase();
  if (limit !== null && used + heldByLinks >= limit) {
    throw new ForbiddenException(
      heldByLinks > 0
        ? `${worldName} has no free ${roleLabel(kind, "PLAYER").toLowerCase()} places. Revoke an unused invite or remove someone first.`
        : `${worldName} has all the ${players} its plan allows (${limit}).`,
    );
  }
}

/** Addresses compare without regard to case; invites store them lowercased. */
function sameEmail(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** An address with all but the first character of its name hidden: "s•••@gmail.com". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email[0]}•••${email.slice(at)}`;
}

function plural(label: string): string {
  return `${label}s`;
}

function memberView(
  row: MemberRow,
  shows: { email: boolean; seat: boolean },
  billingEnabled: boolean,
): WorldMemberView {
  const status =
    row.status === "REMOVED"
      ? "ACTIVE"
      : memberStatusInEffect(
          { status: row.status, statusReason: row.statusReason },
          billingEnabled,
        );
  return {
    id: row.id,
    userId: row.user.id,
    name: displayName(row.user),
    username: row.user.username,
    email: shows.email ? row.user.email : null,
    avatarUrl: row.user.avatarUrl,
    role: row.role,
    // A READ_ONLY member keeps the switch but can't use it.
    isAdmin: row.role === "AUTHOR" && row.isAdmin && status === "ACTIVE",
    usesSeat: shows.seat ? row.role === "AUTHOR" && !row.grandfathered : null,
    status,
    characters: row.characters.map((c): MemberCharacter => c.entity),
    // Abilities are players' switches; Authors/GMs have them all.
    abilities:
      row.role === "PLAYER"
        ? {
            comment: row.canComment,
            partyNotes: row.canPartyNotes,
            connectAi: row.canConnectAi,
          }
        : { comment: true, partyNotes: true, connectAi: true },
    joinedAt: row.createdAt.toISOString(),
    overLimit: null,
  };
}

function inviteView(
  row: InviteRow,
  url: string | null,
  sendFailed: boolean,
): WorldInviteView {
  return {
    id: row.id,
    role: row.role,
    isAdmin: row.role === "AUTHOR" && row.isAdmin,
    email: row.email,
    character: row.character,
    url,
    sendFailed,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    createdBy: displayName(row.createdBy),
  };
}
