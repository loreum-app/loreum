import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  HistoryText,
  RestorePreview,
  SecretSectionInput,
} from "@loreum/types";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import { sectionsBeingRemoved } from "../sections/section-reads";
import {
  isSectionModel,
  markerIds,
  sectionFieldsOf,
  type SectionModel,
} from "../sections/section-text";
import {
  changesSections,
  pickTexts,
  planAuthorSections,
  type SectionChanges,
  writeSectionChanges,
} from "../sections/section-writes";
import { AuditLedgerService } from "./audit-ledger.service";
import type { AuditContext } from "./audit.types";
import { fieldLabel } from "./describe-entry";
import { exposedPassages } from "./exposed-passages";
import {
  captureRecord,
  type LedgerModel,
  recordNoun,
  type RecordSnapshot,
  recordRowOf,
  type Tx,
} from "./record-snapshot";
import { writeRecordTexts } from "./record-texts";
import { digestsById, sectionDigests } from "./section-digests";
import { textsOfVersion } from "./version-texts";
import { textDigest } from "./view-text";

interface Version {
  projectId: string;
  targetId: string;
  afterData: unknown;
}

/** What restoring a version writes, read from the version and the record. */
interface RestorePlan {
  /** Every text the restore stores, by field. */
  texts: Record<string, string | null>;
  sections: SectionPlan | null;
}

/** The part of a restore that can touch the record's secret sections. */
interface SectionPlan {
  model: SectionModel;
  changes: SectionChanges;
  /** The restored texts, as they are now. */
  replaced: Record<string, string | null>;
  /** The record's sections, as they are now. */
  current: SecretSectionInput[];
  /** Sections kept in a restored text that had them elsewhere in the version. */
  staying: string[];
  /**
   * Sections that come back whose rows still exist: authors removed them from
   * a text that is open now, and undoing that would need the rows.
   */
  revived: string[];
}

/** Puts a record's text back to how a history entry left it. */
@Injectable()
export class TextRestoreService {
  constructor(
    private ledger: AuditLedgerService,
    private prisma: PrismaService,
    private config: AppConfig,
  ) {}

  /**
   * What a restore of the entry would do now to the record's secret sections
   * and to who can read their words. Refuses what restore refuses. For authors
   * only.
   */
  async preview(projectId: string, entryId: string): Promise<RestorePreview> {
    const { targetModel, targetId } = await this.ledger.findById(
      projectId,
      entryId,
    );
    const model = targetModel as LedgerModel;
    const plan = await this.prisma.$transaction(async (tx) => {
      const ref = { projectId, model, targetId };
      const current = await captureRecord(tx, ref, { dependents: false });
      return this.plan(tx, projectId, entryId, model, current);
    });
    return previewOf(plan);
  }

  /**
   * Restores the texts an entry changed (see textsOfVersion), with their
   * secret sections, as a new change; everything else about the record stays.
   * For authors only: the texts can hold sections no player may know of.
   * Returns the new history entry.
   *
   * A section whose words change, or that was deleted since, comes back
   * shared with nobody. Who a grant reaches changes over time (a player joins,
   * is given a character, or the players' present moves on), so its date
   * doesn't say who could read the older words. Undoing the restore brings the
   * replaced words back with whom they were shared.
   */
  async restore(projectId: string, entryId: string, actor: AuditContext) {
    // Also refuses an entry the plan no longer keeps.
    const { targetModel, targetId } = await this.ledger.findById(
      projectId,
      entryId,
    );
    const model = targetModel as LedgerModel;
    const restoredId = await this.ledger.transact(actor, async (tx, ledger) => {
      const before = await ledger.capture(projectId, model, targetId, "update");
      // Read under the record's lock: automatic saves can extend the entry.
      const plan = await this.plan(tx, projectId, entryId, model, before);
      if (plan.sections) {
        const { model, changes, revived } = plan.sections;
        await writeSectionChanges(
          tx,
          { projectId, model, recordId: targetId },
          changes,
        );
        await tx.knowledgeGrant.deleteMany({
          where: { sectionId: { in: [...reworded(changes), ...revived] } },
        });
      }
      await writeRecordTexts(tx, model, targetId, plan.texts);
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model,
        targetId,
        before,
      });
      return ledger.entryIdFor(model, targetId)!;
    });
    return this.ledger.findById(projectId, restoredId);
  }

  /**
   * What restoring the entry does to the record as `current` has it. The
   * preview and the restore both follow it, so it makes every check of the
   * restore.
   */
  private async plan(
    tx: Tx,
    projectId: string,
    entryId: string,
    model: LedgerModel,
    current: RecordSnapshot | null,
  ): Promise<RestorePlan> {
    const version = await tx.ledgerEntry.findFirst({
      where: { id: entryId, projectId },
    });
    if (!version) throw new NotFoundException("Ledger entry not found");
    const fields = textsOfVersion(version).map((text) => text.field);
    if (!fields.length) {
      throw new BadRequestException(
        "This entry changed no text that can be restored.",
      );
    }
    if (!current) {
      throw new ConflictException(
        `This version can't be restored: the ${recordNoun(model)} no longer exists.`,
      );
    }
    const view = version.afterData as Record<string, string | null>;
    const restored = Object.fromEntries(
      fields.map((field) => [field, view[field] ?? null]),
    );
    const sections = isSectionModel(model)
      ? await this.planSections(tx, model, version, restored, current)
      : null;
    const texts = { ...restored, ...sections?.changes.texts };
    const stored = recordRowOf(current);
    if (
      !(sections && changesSections(sections.changes)) &&
      Object.keys(texts).every(
        (field) => (texts[field] ?? null) === (stored[field] ?? null),
      )
    ) {
      throw new ConflictException("This version is the current text.");
    }
    return { texts, sections };
  }

  private async planSections(
    tx: Tx,
    model: SectionModel,
    version: Version,
    restored: Record<string, string | null>,
    snapshot: RecordSnapshot,
  ): Promise<SectionPlan> {
    const fields = sectionFieldsOf(model);
    const sent = pickTexts(restored, fields);
    const stored = pickTexts(recordRowOf(snapshot), fields);
    const wanted = await sectionsOfVersion(tx, model, version, sent);
    const current = (snapshot.rows.textSection ??
      []) as unknown as SecretSectionInput[];
    const known = new Set(
      Object.values(
        pickTexts((version.afterData ?? {}) as object, fields),
      ).flatMap(markerIds),
    );
    const kept = new Set(wanted.map(({ id }) => id));
    const others = current.filter(
      ({ id, field }) =>
        !kept.has(id) && field in sent && markerIds(stored[field]).includes(id),
    );
    const changes = await planAuthorSections(
      tx,
      this.config,
      {
        projectId: version.projectId,
        model,
        recordId: version.targetId,
        // Listed without a marker in the text, a section is deleted. One that
        // the version had in another text isn't new, so it isn't listed, and
        // its marker stays.
        sections: [...wanted, ...others.filter(({ id }) => !known.has(id))].map(
          ({ id, field, body }) => ({ id, field, body }),
        ),
      },
      sent,
      stored,
    );
    const removed = await sectionsBeingRemoved(tx, model, [version.targetId]);
    const present = new Set(Object.values(stored).flatMap(markerIds));
    return {
      model,
      changes,
      replaced: pickTexts(stored, Object.keys(sent)),
      current,
      staying: others.filter(({ id }) => known.has(id)).map(({ id }) => id),
      revived: wanted
        .filter(({ id }) => removed.has(id) && !present.has(id))
        .map(({ id }) => id),
    };
  }
}

/** The sections that get other words. */
function reworded({ updated }: SectionChanges): string[] {
  return updated
    .filter(({ from, to }) => from.body !== to.body)
    .map(({ to }) => to.id);
}

function previewOf({ sections }: RestorePlan): RestorePreview {
  if (!sections) {
    return {
      sections: { reworded: 0, returning: 0, removed: 0, staying: 0 },
      otherTexts: [],
      exposed: [],
    };
  }
  const { model, changes, replaced, current, staying, revived } = sections;
  return {
    sections: {
      reworded: reworded(changes).filter((id) => !revived.includes(id)).length,
      returning: changes.created.length + revived.length,
      removed: changes.deleted.length,
      staying: staying.length,
    },
    otherTexts: otherTexts(model, changes, replaced),
    exposed: [
      ...new Set(
        Object.entries(replaced).flatMap(([field, text]) =>
          exposedPassages({
            restored: changes.texts[field] ?? "",
            current: text ?? "",
            sections: current.map(({ body }) => body),
          }),
        ),
      ),
    ],
  };
}

/** The texts that aren't restored and lose a section to one that is. */
function otherTexts(
  model: SectionModel,
  { updated }: SectionChanges,
  replaced: Record<string, string | null>,
): HistoryText[] {
  const fields = updated
    .filter(({ from, to }) => from.field !== to.field)
    .map(({ from }) => from.field)
    .filter((field) => !(field in replaced));
  return [...new Set(fields)].map((field) => ({
    field,
    label: fieldLabel(model, field),
  }));
}

/**
 * The secret sections of a version's texts. Its view keeps only digests of the
 * sections' words, so the words are found where they are still kept: in the
 * record, or in what a later change of them replaced (its restore data). A
 * section's digest tells its words in the version from others it had.
 */
async function sectionsOfVersion(
  tx: Tx,
  model: SectionModel,
  { projectId, targetId, afterData }: Version,
  texts: Record<string, string | null>,
): Promise<SecretSectionInput[]> {
  const digests = sectionDigests(afterData);
  // Without any section, a marker in the text is one of no section, which
  // saving the text removes.
  if (!digests.length) return [];
  const wanted = new Map(
    Object.entries(texts).flatMap(([field, text]) =>
      markerIds(text).map((id) => [id, field] as const),
    ),
  );
  if (!wanted.size) return [];
  const ids = [...wanted.keys()];
  const candidates = await tx.$queryRaw<{ id: string; body: string }[]>`
    SELECT "id", "body" FROM "text_sections"
    WHERE "projectId" = ${projectId} AND "id" = ANY(${ids}::text[])
    UNION
    SELECT section->>'id', section->>'body'
    FROM "ledger_entries" l,
      jsonb_array_elements(
        CASE jsonb_typeof(l."restoreData"->'rows'->'textSection')
          WHEN 'array' THEN l."restoreData"->'rows'->'textSection'
        END) AS section
    WHERE l."projectId" = ${projectId} AND l."targetModel" = ${model}
      AND l."targetId" = ${targetId}
      AND section->>'id' = ANY(${ids}::text[])`;
  const digestOf = digestsById(model, afterData);
  return [...wanted].map(([id, field]) => {
    const bodies = candidates
      .filter(
        (candidate) =>
          candidate.id === id &&
          (digestOf
            ? digestOf.get(id) === textDigest(candidate.body)
            : digests.includes(textDigest(candidate.body))),
      )
      .map(({ body }) => body);
    if (!bodies.length) {
      throw new ConflictException(
        "This version can't be restored: the words of one of its secret sections are no longer in the history.",
      );
    }
    if (bodies.length > 1) {
      throw new ConflictException(
        "This version can't be restored: the history doesn't say which words one of its secret sections had.",
      );
    }
    return { id, field, body: bodies[0]! };
  });
}
