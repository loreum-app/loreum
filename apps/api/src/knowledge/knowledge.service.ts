import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  CharacterKnowledgeItem,
  Knowledge,
  KnowledgeChange,
  KnowledgeGrant,
  KnowledgeKind,
  PlayersNow,
} from "@loreum/types";
import { Prisma, type KnowledgeAudience } from "../../generated/prisma/client";
import type { AuditContext } from "../audit/audit.types";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import type { LedgerModel, Tx } from "../audit/record-snapshot";
import { excerptOf } from "../audit/view-text";
import { AppConfig } from "../config/app.config";
import {
  calendarForWrite,
  loadStatusCalendar,
} from "../entities/entity-statuses";
import type { StatusCalendar } from "../timeline/era-calendar";
import { displayName } from "../members/member-abilities";
import { PrismaService } from "../prisma/prisma.service";
import { assertWorldHasQuests } from "../quests/linked-records";
import {
  boundEventSelect,
  checkBound,
  loadBoundEvents,
} from "../timeline/period-bounds";
import {
  boundInput,
  grantInclude,
  type GrantRow,
  sameColumns,
  TARGET_COLUMN,
  type TargetColumn,
  writeKnowledge,
} from "./knowledge-writes";
import { momentView } from "./moment-view";
import { isAuthorsOnlyText } from "../sections/section-text";
import { secretFlag } from "../world-access/record-secrets";
import {
  fromOf,
  isActive,
  playersNowOf,
  playersNowSelect,
  storyMoment,
  type StoryMoment,
} from "../world-access/world-knowledge";

/** What a request about a kind of target reads and writes. */
interface Target {
  /** The record whose history the change belongs to. */
  owner: { model: LedgerModel; id: string };
  column: TargetColumn;
  secret: boolean;
  /** A section of a text that only authors read, which can't be shared. */
  authorsOnly?: boolean;
}

const recordSelect = {
  id: true,
  name: true,
  slug: true,
  type: true,
  item: { select: { itemType: { select: { slug: true } } } },
} satisfies Prisma.EntitySelect;

type EntityRecord = Prisma.EntityGetPayload<{ select: typeof recordSelect }>;

const knownInclude = {
  fromEvent: { select: boundEventSelect },
  entity: { select: recordSelect },
  loreArticle: { select: { title: true, slug: true } },
  timelineEvent: { select: { name: true } },
  era: { select: { name: true } },
  relationship: {
    select: {
      label: true,
      sourceEntity: { select: { name: true } },
      targetEntity: { select: { name: true } },
    },
  },
  entityName: { select: { name: true, entity: { select: recordSelect } } },
  entityStatus: { select: { status: true, entity: { select: recordSelect } } },
  quest: { select: { name: true, slug: true } },
  section: {
    select: {
      body: true,
      entity: { select: recordSelect },
      loreArticle: { select: { title: true, slug: true } },
      timelineEvent: { select: { name: true } },
    },
  },
} satisfies Prisma.KnowledgeGrantInclude;

type KnownRow = Prisma.KnowledgeGrantGetPayload<{
  include: typeof knownInclude;
}>;

const AUDIENCE_ORDER: Record<KnowledgeAudience, number> = {
  ALL_PLAYERS: 0,
  CHARACTER: 1,
  MEMBER: 2,
};

/**
 * Who knows what a world hides from its players: grants about records and
 * their parts, and the players' present that says which grants have started.
 * What a grant shows a reader is worked out in world-access/visibility.ts.
 *
 * A change to the grants about a record is recorded in that record's history,
 * as an UPDATE of it: a grant about another name, a status change, or a
 * section is recorded in the history of the record it belongs to.
 */
@Injectable()
export class KnowledgeService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
  ) {}

  async get(
    projectId: string,
    kind: KnowledgeKind,
    id: string,
  ): Promise<Knowledge> {
    return this.read(
      this.prisma,
      projectId,
      await this.locate(this.prisma, projectId, kind, id),
      id,
    );
  }

  /**
   * Changes whether something is secret and who knows it, in one history
   * entry. `edit` gets what is stored, read under the record's lock, and
   * returns the change to make. A save that changes nothing records nothing.
   */
  async change(
    projectId: string,
    kind: KnowledgeKind,
    id: string,
    edit: (stored: Knowledge) => KnowledgeChange,
    audit?: AuditContext,
  ): Promise<{ knowledge: Knowledge; historyEntryId: string | null }> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      if (kind === "quest") await assertWorldHasQuests(tx, projectId);
      const { owner } = await this.locate(tx, projectId, kind, id);
      const before = await ledger.capture(
        projectId,
        owner.model,
        owner.id,
        "update",
      );
      // Read again under the lock.
      const target = await this.locate(tx, projectId, kind, id);
      const change = edit(await this.read(tx, projectId, target, id));
      if (target.authorsOnly && change.set?.length) {
        throw new BadRequestException(
          "Only the world's authors read Notes, so a secret section in them can't be shared. Move it to another text first.",
        );
      }

      const secret = change.secret ?? target.secret;
      const secretChanged = secret !== target.secret;
      if (secretChanged) await this.writeSecret(tx, kind, id, secret);
      const grantsChanged = await writeKnowledge(
        tx,
        projectId,
        kind,
        id,
        change,
      );
      if (secretChanged || grantsChanged) {
        await ledger.record({
          projectId,
          operation: "UPDATE",
          model: owner.model,
          targetId: owner.id,
          before,
        });
      }
      return {
        knowledge: await this.read(tx, projectId, { ...target, secret }, id),
        historyEntryId:
          (secretChanged || grantsChanged
            ? ledger.entryIdFor(owner.model, owner.id)
            : undefined) ?? null,
      };
    });
  }

  /**
   * What is known to a character, in story order: first what they knew from
   * the start, then by when they learned it, and last what the calendar can't
   * place.
   */
  async ofCharacter(
    projectId: string,
    characterId: string,
  ): Promise<CharacterKnowledgeItem[]> {
    const character = await this.prisma.entity.findFirst({
      where: { id: characterId, projectId, type: "CHARACTER" },
      select: { id: true },
    });
    if (!character) throw new NotFoundException("Character not found");
    const [calendar, playersNow, rows] = await Promise.all([
      loadStatusCalendar(this.prisma, projectId),
      this.playersNow(this.prisma, projectId),
      this.prisma.knowledgeGrant.findMany({
        where: {
          projectId,
          characterId,
          ...(!this.config.quests.enabled && { questId: null }),
        },
        include: knownInclude,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    ]);
    return rows
      .map((row) => {
        const from = storyMoment(fromOf(row), calendar);
        return {
          position: from ? (from.at?.first ?? Infinity) : -Infinity,
          item: {
            ...knownThing(row),
            from: momentView(fromOf(row), calendar),
            active: isActive(from, playersNow),
            note: row.note,
          },
        };
      })
      .sort((a, b) =>
        a.position === b.position ? 0 : a.position < b.position ? -1 : 1,
      )
      .map(({ item }) => item);
  }

  /** The world's players with the characters they have, for choosing whom to tell. */
  async players(projectId: string) {
    const rows = await this.prisma.worldMember.findMany({
      where: { projectId, role: "PLAYER", status: { not: "REMOVED" } },
      select: {
        id: true,
        user: { select: { name: true, username: true } },
        characters: {
          select: { entity: { select: { name: true, slug: true } } },
          orderBy: { entity: { name: "asc" } },
        },
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((row) => ({
      memberId: row.id,
      name: displayName(row.user),
      characters: row.characters.map(({ entity }) => entity),
    }));
  }

  /**
   * Moves the players' present to an event or a date, or clears it with a
   * null eventId. Grants that hold from a later moment wait until it passes
   * them.
   */
  async setPlayersNow(
    projectId: string,
    request: {
      eventId?: string | null;
      date?: string;
      dateWritten?: string;
    },
    audit?: AuditContext,
  ): Promise<{ playersNow: PlayersNow; historyEntryId: string | null }> {
    const sent = [request.eventId, request.date ?? request.dateWritten];
    if (sent.filter((value) => value !== undefined).length !== 1) {
      throw new BadRequestException(
        "Send either eventId or a date. A null eventId clears the players' present.",
      );
    }
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "Project",
        projectId,
        "update",
      );
      const calendar = await calendarForWrite(tx, projectId);
      const events = await loadBoundEvents(tx, projectId, [request]);
      const stored = await tx.project.findUniqueOrThrow({
        where: { id: projectId },
        select: {
          playersNowSet: true,
          playersNowEventId: true,
          playersNowDate: true,
          playersNowValue: true,
          playersNowWritten: true,
        },
      });
      const moment = checkBound(
        boundInput(request, "The players' present", calendar),
        "start",
        "the players' present",
        calendar,
        events,
        {
          date: stored.playersNowDate,
          dateValue: stored.playersNowValue,
          dateWritten: stored.playersNowWritten,
        },
      );
      const playersNow = {
        playersNowSet: moment !== null,
        playersNowEventId: moment?.eventId ?? null,
        playersNowDate: moment?.date ?? null,
        playersNowValue: moment?.dateValue ?? null,
        playersNowWritten: moment?.dateWritten ?? null,
      };
      if (sameColumns(stored, playersNow)) {
        return { playersNow, historyEntryId: null };
      }
      await tx.project.update({ where: { id: projectId }, data: playersNow });
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Project",
        targetId: projectId,
        before,
      });
      return {
        playersNow,
        historyEntryId: ledger.entryIdFor("Project", projectId) ?? null,
      };
    });
  }

  private async playersNow(
    db: Tx,
    projectId: string,
  ): Promise<StoryMoment | null> {
    return playersNowOf(
      await db.project.findUniqueOrThrow({
        where: { id: projectId },
        select: playersNowSelect,
      }),
    );
  }

  private async read(
    db: Tx,
    projectId: string,
    target: Target,
    id: string,
  ): Promise<Knowledge> {
    const calendar = await loadStatusCalendar(db, projectId);
    const playersNow = await this.playersNow(db, projectId);
    const rows = await db.knowledgeGrant.findMany({
      where: { projectId, [target.column]: id },
      include: grantInclude,
    });
    return {
      secret: target.secret,
      grants: rows
        .map((row) => grantView(row, calendar, playersNow))
        .sort(byRecipient),
    };
  }

  /** The target of a request, from this world only. */
  private async locate(
    db: Tx,
    projectId: string,
    kind: KnowledgeKind,
    id: string,
  ): Promise<Target> {
    const column = TARGET_COLUMN[kind];
    const inWorld = { id, projectId };
    const own = (
      model: LedgerModel,
      row: { secret: boolean } | null,
    ): Target | null =>
      row && { owner: { model, id }, column, secret: row.secret };
    const secret = { secret: true } as const;
    let target: Target | null = null;
    switch (kind) {
      case "entity":
        target = own(
          "Entity",
          await db.entity.findFirst({ where: inWorld, select: secret }),
        );
        break;
      case "lore":
        target = own(
          "LoreArticle",
          await db.loreArticle.findFirst({ where: inWorld, select: secret }),
        );
        break;
      case "event":
        target = own(
          "TimelineEvent",
          await db.timelineEvent.findFirst({ where: inWorld, select: secret }),
        );
        break;
      case "era":
        target = own(
          "Era",
          await db.era.findFirst({ where: inWorld, select: secret }),
        );
        break;
      case "relationship":
        target = own(
          "Relationship",
          await db.relationship.findFirst({ where: inWorld, select: secret }),
        );
        break;
      case "name":
      case "status": {
        const query = {
          where: { id, entity: { projectId } },
          select: { secret: true, entityId: true },
        } as const;
        const row =
          kind === "name"
            ? await db.entityName.findFirst(query)
            : await db.entityStatus.findFirst(query);
        target = row && {
          owner: { model: "Entity", id: row.entityId },
          column,
          secret: row.secret,
        };
        break;
      }
      case "quest": {
        if (!this.config.quests.enabled) break;
        const quest = await db.quest.findFirst({
          where: inWorld,
          select: { shownToPlayers: true },
        });
        target = own("Quest", quest && { secret: !quest.shownToPlayers });
        break;
      }
      case "section": {
        const section = await db.textSection.findFirst({
          where: inWorld,
          select: {
            entityId: true,
            loreArticleId: true,
            timelineEventId: true,
            field: true,
          },
        });
        const owner = section && ownerOfSection(section);
        target = owner && {
          owner,
          column,
          secret: true,
          authorsOnly: isAuthorsOnlyText(owner.model, section.field),
        };
        break;
      }
    }
    if (!target) throw new NotFoundException(`${KIND_LABEL[kind]} not found`);
    return target;
  }

  private async writeSecret(
    tx: Tx,
    kind: KnowledgeKind,
    id: string,
    value: boolean,
  ): Promise<void> {
    const args = {
      where: { id },
      data: { secret: secretFlag(this.config, value) },
    };
    switch (kind) {
      case "entity":
        await tx.entity.update(args);
        return;
      case "lore":
        await tx.loreArticle.update(args);
        return;
      case "event":
        await tx.timelineEvent.update(args);
        return;
      case "era":
        await tx.era.update(args);
        return;
      case "relationship":
        await tx.relationship.update(args);
        return;
      case "name":
        await tx.entityName.update(args);
        return;
      case "status":
        await tx.entityStatus.update(args);
        return;
      case "quest":
        await tx.quest.update({
          where: { id },
          data: { shownToPlayers: !value },
        });
        return;
      case "section":
        throw new BadRequestException(
          "A secret section is always secret. To show it to everyone, remove the section and keep its text.",
        );
    }
  }
}

const KIND_LABEL: Record<KnowledgeKind, string> = {
  entity: "Entity",
  lore: "Lore article",
  event: "Timeline event",
  era: "Era",
  relationship: "Relationship",
  name: "Other name",
  status: "Status change",
  quest: "Quest",
  section: "Secret section",
};

function ownerOfSection(section: {
  entityId: string | null;
  loreArticleId: string | null;
  timelineEventId: string | null;
}): Target["owner"] | null {
  if (section.entityId) return { model: "Entity", id: section.entityId };
  if (section.loreArticleId) {
    return { model: "LoreArticle", id: section.loreArticleId };
  }
  if (section.timelineEventId) {
    return { model: "TimelineEvent", id: section.timelineEventId };
  }
  return null;
}

function grantView(
  row: GrantRow,
  calendar: StatusCalendar,
  playersNow: StoryMoment | null,
): KnowledgeGrant {
  return {
    id: row.id,
    audience: row.audience,
    character: row.character,
    member: row.member && {
      id: row.member.id,
      name: displayName(row.member.user),
    },
    from: momentView(fromOf(row), calendar),
    active: isActive(storyMoment(fromOf(row), calendar), playersNow),
    note: row.note,
  };
}

/** All players first, then characters and then players, each by name. */
function byRecipient(a: KnowledgeGrant, b: KnowledgeGrant): number {
  const name = (grant: KnowledgeGrant) =>
    grant.character?.name ?? grant.member?.name ?? "";
  return (
    AUDIENCE_ORDER[a.audience] - AUDIENCE_ORDER[b.audience] ||
    name(a).localeCompare(name(b)) ||
    (a.id < b.id ? -1 : 1)
  );
}

type KnownThing = Pick<
  CharacterKnowledgeItem,
  "kind" | "id" | "label" | "record"
>;

const entityRecord = (
  entity: EntityRecord,
): CharacterKnowledgeItem["record"] => ({
  model: "Entity",
  name: entity.name,
  slug: entity.slug,
  entityType: entity.type,
  itemTypeSlug: entity.item?.itemType?.slug ?? null,
});

const otherRecord = (
  model: "LoreArticle" | "TimelineEvent" | "Quest",
  name: string,
  slug: string | null,
): CharacterKnowledgeItem["record"] => ({
  model,
  name,
  slug,
  entityType: null,
  itemTypeSlug: null,
});

/** What a grant is about, as a list of what a character knows shows it. */
function knownThing(row: KnownRow): KnownThing {
  if (row.entity) {
    return {
      kind: "entity",
      id: row.entity.id,
      label: row.entity.name,
      record: entityRecord(row.entity),
    };
  }
  if (row.loreArticle) {
    const { title, slug } = row.loreArticle;
    return {
      kind: "lore",
      id: row.loreArticleId!,
      label: title,
      record: otherRecord("LoreArticle", title, slug),
    };
  }
  if (row.timelineEvent) {
    const { name } = row.timelineEvent;
    return {
      kind: "event",
      id: row.timelineEventId!,
      label: name,
      record: otherRecord("TimelineEvent", name, null),
    };
  }
  if (row.era) {
    return { kind: "era", id: row.eraId!, label: row.era.name, record: null };
  }
  if (row.relationship) {
    const { sourceEntity, label, targetEntity } = row.relationship;
    return {
      kind: "relationship",
      id: row.relationshipId!,
      label: `${sourceEntity.name}, ${label}, ${targetEntity.name}`,
      record: null,
    };
  }
  if (row.entityName) {
    return {
      kind: "name",
      id: row.entityNameId!,
      label: row.entityName.name,
      record: entityRecord(row.entityName.entity),
    };
  }
  if (row.entityStatus) {
    return {
      kind: "status",
      id: row.entityStatusId!,
      label: row.entityStatus.status,
      record: entityRecord(row.entityStatus.entity),
    };
  }
  if (row.quest) {
    const { name, slug } = row.quest;
    return {
      kind: "quest",
      id: row.questId!,
      label: name,
      record: otherRecord("Quest", name, slug),
    };
  }
  if (row.section) {
    const { body, entity, loreArticle, timelineEvent } = row.section;
    return {
      kind: "section",
      id: row.sectionId!,
      label: excerptOf(body.trim()),
      record: entity
        ? entityRecord(entity)
        : loreArticle
          ? otherRecord("LoreArticle", loreArticle.title, loreArticle.slug)
          : timelineEvent &&
            otherRecord("TimelineEvent", timelineEvent.name, null),
    };
  }
  // A CHECK constraint keeps exactly one target set.
  throw new Error(`Grant ${row.id} is about nothing`);
}
