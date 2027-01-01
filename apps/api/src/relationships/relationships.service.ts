import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  EntityNameBoundInput,
  Relationship,
  RelationshipMeaning,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { Visibility } from "../world-access/visibility";
import { PrismaService } from "../prisma/prisma.service";
import { secretFlag } from "../world-access/record-secrets";
import { writeKnowledge } from "../knowledge/knowledge-writes";
import { AppConfig } from "../config/app.config";
import { Tx } from "../audit/record-snapshot";
import {
  AuditLedgerService,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { assertAsExpected } from "../audit/expected-values";
import { EntitiesService } from "../entities/entities.service";
import { TreeLayoutsService } from "./tree-layouts.service";
import { CreateRelationshipDto } from "./dto/create-relationship.dto";
import { CreateLinkedEntityDto } from "./dto/create-linked-entity.dto";
import type { SetRelationshipFamiliesDto } from "./dto/set-relationship-families.dto";
import { UpdateRelationshipDto } from "./dto/update-relationship.dto";
import {
  loadRelationships,
  relationshipInclude,
  relationshipViews,
  type RelationshipRow,
} from "./relationship-view";
import {
  assertFamilyFits,
  assertKindFits,
  assertMeaningFits,
  assertMeaningIsNew,
  assertNoMembershipOverlap,
  MAX_LABEL_LENGTH,
  prepareBounds,
  prepareLabels,
} from "./relationship-writes";

const MEMBER_LABEL = "Member of";
const ORGANIZATION_SIDE_LABEL = "Has member";

@Injectable()
export class RelationshipsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
    private entitiesService: EntitiesService,
    private treeLayouts: TreeLayoutsService,
  ) {}

  /** Also returns the history entry that undoes it. */
  async create(
    projectId: string,
    dto: CreateRelationshipDto,
    audit?: AuditContext,
  ): Promise<{ relationship: Relationship; historyEntryId: string | null }> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const source = await this.entitiesService.findBySlug(
        projectId,
        dto.sourceEntitySlug,
        tx,
      );
      const target = await this.entitiesService.findBySlug(
        projectId,
        dto.targetEntitySlug,
        tx,
      );

      const kind = dto.kind ?? "general";
      assertKindFits(kind, source, target);
      assertMeaningFits(dto.meaning, kind, source.id, target.id);
      assertFamilyFits(dto.family, kind, source, target);
      const { label, targetLabel } = prepareLabels(dto);
      const bounds = await prepareBounds(tx, projectId, label, dto, null);
      if (kind === "membership") {
        await assertNoMembershipOverlap(
          tx,
          projectId,
          source.id,
          target.id,
          bounds.period,
          null,
          { character: source.name, organization: target.name },
        );
      }
      if (dto.meaning) {
        await assertMeaningIsNew(
          tx,
          projectId,
          null,
          dto.meaning,
          source,
          target,
        );
      }

      const created = await tx.relationship.create({
        data: {
          projectId,
          sourceEntityId: source.id,
          targetEntityId: target.id,
          kind,
          meaning: dto.meaning,
          label,
          targetLabel,
          family: dto.family,
          description: dto.description,
          secret: secretFlag(this.config, dto.secret),
          ...(dto.metadata && {
            metadata: dto.metadata as Prisma.InputJsonValue,
          }),
          ...bounds.columns,
        },
        include: relationshipInclude,
      });

      await writeKnowledge(
        tx,
        projectId,
        "relationship",
        created.id,
        dto.knowledge,
      );

      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Relationship",
        targetId: created.id,
      });

      return {
        relationship: await this.workspaceView(tx, projectId, created),
        historyEntryId: ledger.entryIdFor("Relationship", created.id) ?? null,
      };
    });
  }

  /**
   * Creates an entity and its relationship to an existing one, both or
   * neither. The history entry undoes both.
   */
  async createLinkedEntity(
    projectId: string,
    dto: CreateLinkedEntityDto,
    audit: AuditContext,
  ) {
    const { result: entity, historyEntryId } = await this.auditLedger.batch(
      projectId,
      audit,
      async () => {
        const created = await this.entitiesService.create(
          projectId,
          dto.entity,
          audit,
        );
        const [source, target] =
          dto.newEntityIs === "source"
            ? [created.slug, dto.otherEntitySlug]
            : [dto.otherEntitySlug, created.slug];
        await this.create(
          projectId,
          {
            sourceEntitySlug: source,
            targetEntitySlug: target,
            label: dto.label,
            targetLabel: dto.targetLabel,
            meaning: dto.meaning,
          },
          audit,
        );
        if (dto.place) {
          const { forward, side, ...tree } = dto.place;
          await this.treeLayouts.arrange(
            projectId,
            { ...tree, moved: [{ entityId: created.id, forward, side }] },
            audit,
          );
        }
        return created;
      },
      { lockRenames: false },
    );
    return { entity, historyEntryId };
  }

  /**
   * An author's view of one stored relationship, after their write: secret
   * statuses count toward ages.
   */
  private async workspaceView(
    db: Tx,
    projectId: string,
    row: RelationshipRow,
  ): Promise<Relationship> {
    const [view] = await relationshipViews(
      db,
      projectId,
      [row],
      Visibility.all(),
    );
    return view!;
  }

  /**
   * The relationships the reader may see. Ages and periods come from status
   * changes and names the reader may see too.
   */
  async findAllByProject(
    projectId: string,
    filters: { entity?: string; meaning?: RelationshipMeaning | "any" },
    visibility: Visibility,
  ) {
    // The entity filter reaches an entity the way every other read does
    // (Visibility.where.entityAt), so a hidden name finds nothing.
    let entity = filters.entity;
    if (entity !== undefined && visibility.restricted) {
      const reached = await this.prisma.entity.findFirst({
        where: { projectId, ...visibility.where.entityAt(entity) },
        select: { slug: true },
      });
      if (!reached) return [];
      entity = reached.slug;
    }
    const rows = await loadRelationships(this.prisma, projectId, {
      entity,
      meaning: filters.meaning,
      reader: visibility,
    });
    return rows.filter((row) => !visibility.hides(row.id));
  }

  /** One relationship as the reader may see it. */
  async findById(
    projectId: string,
    id: string,
    reader: Visibility,
    db: Tx = this.prisma,
  ) {
    const [relationship] = await loadRelationships(db, projectId, {
      id,
      reader,
    });
    if (!relationship || reader.hides(relationship.id)) {
      throw new NotFoundException("Relationship not found");
    }
    return relationship;
  }

  private async findRowById(projectId: string, id: string, db: Tx) {
    const row = await db.relationship.findFirst({
      where: { id, projectId },
      include: relationshipInclude,
    });
    if (!row) {
      throw new NotFoundException("Relationship not found");
    }
    return row;
  }

  async update(
    projectId: string,
    id: string,
    dto: UpdateRelationshipDto,
    audit?: AuditContext,
  ) {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const found = await this.findRowById(projectId, id, tx);
      const before = await ledger.capture(
        projectId,
        "Relationship",
        found.id,
        "update",
      );
      // Read again under the record's lock, so the fields the request leaves
      // out, and the overlap check, start from the latest committed row.
      const relationship = await this.findRowById(projectId, id, tx);
      await assertAsExpected(dto.expected, () =>
        this.workspaceView(tx, projectId, relationship),
      );

      const labels = prepareLabels(dto, relationship);
      const bounds = await prepareBounds(
        tx,
        projectId,
        labels.label,
        dto,
        relationship,
      );
      const kind = dto.kind ?? relationship.kind;
      const { source, target } = dto.swapEnds
        ? {
            source: relationship.targetEntity,
            target: relationship.sourceEntity,
          }
        : {
            source: relationship.sourceEntity,
            target: relationship.targetEntity,
          };
      const family =
        dto.family === undefined ? relationship.family : dto.family;
      if (dto.family !== undefined || dto.kind !== undefined) {
        assertFamilyFits(family, kind, source, target);
      }
      const membershipChanged =
        dto.swapEnds === true ||
        dto.kind !== undefined ||
        dto.start !== undefined ||
        dto.end !== undefined;
      if (kind === "membership" && membershipChanged) {
        assertKindFits(kind, source, target);
        await assertNoMembershipOverlap(
          tx,
          projectId,
          source.id,
          target.id,
          bounds.period,
          relationship.id,
          { character: source.name, organization: target.name },
        );
      }
      const meaning =
        dto.meaning === undefined ? relationship.meaning : dto.meaning;
      if (dto.meaning !== undefined || dto.kind !== undefined) {
        assertMeaningFits(meaning, kind, source.id, target.id);
      }
      if (meaning && (dto.swapEnds || meaning !== relationship.meaning)) {
        await assertMeaningIsNew(
          tx,
          projectId,
          relationship.id,
          meaning,
          source,
          target,
        );
      }
      const data: Prisma.RelationshipUncheckedUpdateInput = {
        ...labels,
        ...bounds.columns,
      };
      if (dto.swapEnds) {
        data.sourceEntityId = source.id;
        data.targetEntityId = target.id;
      }
      if (dto.kind !== undefined) data.kind = dto.kind;
      if (dto.meaning !== undefined) data.meaning = dto.meaning;
      if (dto.family !== undefined) data.family = dto.family;
      if (dto.description !== undefined) data.description = dto.description;
      if (dto.secret !== undefined) {
        data.secret = secretFlag(this.config, dto.secret);
      }
      if (dto.metadata !== undefined)
        data.metadata = dto.metadata as Prisma.InputJsonValue;

      const updated = await tx.relationship.update({
        where: { id: relationship.id },
        data,
        include: relationshipInclude,
      });

      await writeKnowledge(
        tx,
        projectId,
        "relationship",
        updated.id,
        dto.knowledge,
      );

      await ledger.record({
        projectId,
        operation: "UPDATE",
        model: "Relationship",
        targetId: updated.id,
        before,
      });

      return this.workspaceView(tx, projectId, updated);
    });
  }

  /**
   * Sets what several relationships mean for the family tree, as one entry in
   * the world's history. Nothing is saved when one of them can't be family,
   * and a relationship that means this already is left out of the entry.
   */
  async setFamilies(
    projectId: string,
    changes: SetRelationshipFamiliesDto["changes"],
    audit: AuditContext,
  ): Promise<{
    relationships: Relationship[];
    historyEntryId: string | null;
  }> {
    if (new Set(changes.map(({ id }) => id)).size !== changes.length) {
      throw new BadRequestException("List each relationship once.");
    }
    // In id order, the order undo locks them in.
    const ordered = [...changes].sort((a, b) => (a.id < b.id ? -1 : 1));
    const { result, historyEntryId } = await this.auditLedger.batch(
      projectId,
      audit,
      async () => {
        const updated: Relationship[] = [];
        for (const { id, family } of ordered) {
          const unchanged = await this.auditLedger.transact(
            audit,
            async (tx) => {
              const row = await this.findRowById(projectId, id, tx);
              return row.family === family
                ? this.workspaceView(tx, projectId, row)
                : null;
            },
          );
          updated.push(
            unchanged ?? (await this.update(projectId, id, { family }, audit)),
          );
        }
        return updated;
      },
      { lockRenames: false },
    );
    return { relationships: result, historyEntryId };
  }

  /** Returns the history entry that undoes it. */
  async delete(
    projectId: string,
    id: string,
    audit?: AuditContext,
  ): Promise<string | null> {
    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const relationship = await this.findRowById(projectId, id, tx);
      await this.deleteRow(tx, ledger, projectId, relationship);
      return ledger.entryIdFor("Relationship", relationship.id) ?? null;
    });
  }

  private async deleteRow(
    tx: Tx,
    ledger: LedgerWriter,
    projectId: string,
    relationship: RelationshipRow,
  ) {
    const before = await ledger.capture(
      projectId,
      "Relationship",
      relationship.id,
      "delete",
    );

    await tx.relationship.delete({ where: { id: relationship.id } });

    await ledger.record({
      projectId,
      operation: "DELETE",
      model: "Relationship",
      targetId: relationship.id,
      before,
    });
  }

  /**
   * Makes a character a member of an organization: a membership relationship
   * labelled with the role as typed ("Member of" without one) and "Has
   * member" on the organization's side. Refused when it would overlap
   * another membership of the same pair.
   */
  async addMembership(
    projectId: string,
    input: {
      organizationSlug: string;
      characterSlug: string;
      role?: string;
      start?: EntityNameBoundInput | null;
      end?: EntityNameBoundInput | null;
    },
    audit?: AuditContext,
  ): Promise<Relationship> {
    const role = input.role?.trim() ?? "";
    if (role.length > MAX_LABEL_LENGTH) {
      throw new BadRequestException(
        `The role is longer than ${MAX_LABEL_LENGTH} characters.`,
      );
    }
    const { relationship } = await this.create(
      projectId,
      {
        sourceEntitySlug: input.characterSlug,
        targetEntitySlug: input.organizationSlug,
        kind: "membership",
        label: role || MEMBER_LABEL,
        targetLabel: ORGANIZATION_SIDE_LABEL,
        start: input.start,
        end: input.end,
      },
      audit,
    );
    return relationship;
  }

  /**
   * Deletes a character's membership in an organization. Refused when the
   * pair has more than one membership, because the slugs can't say which;
   * the client deletes one by its relationship id instead.
   */
  async removeMembership(
    projectId: string,
    organizationSlug: string,
    characterSlug: string,
    audit?: AuditContext,
  ): Promise<void> {
    await this.auditLedger.transact(audit, async (tx, ledger) => {
      const organization = await this.entitiesService.findBySlug(
        projectId,
        organizationSlug,
        tx,
      );
      const character = await this.entitiesService.findBySlug(
        projectId,
        characterSlug,
        tx,
      );
      assertKindFits("membership", character, organization);

      const memberships = await tx.relationship.findMany({
        where: {
          projectId,
          kind: "membership",
          sourceEntityId: character.id,
          targetEntityId: organization.id,
        },
        include: relationshipInclude,
      });
      const [membership] = memberships;
      if (!membership) {
        throw new NotFoundException(
          `${character.name} is not a member of ${organization.name}.`,
        );
      }
      if (memberships.length > 1) {
        const ids = memberships
          .map((m) => m.id)
          .sort()
          .join(", ");
        throw new BadRequestException(
          `${character.name} has ${memberships.length} memberships in ${organization.name} (relationships ${ids}). Delete one by its relationship id instead.`,
        );
      }
      await this.deleteRow(tx, ledger, projectId, membership);
    });
  }
}
