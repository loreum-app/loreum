import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { countWords } from "@loreum/references";
import type { RestorePreview, SecretSectionInput } from "@loreum/types";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import {
  isSectionModel,
  markerIds,
  sectionFieldsOf,
  type SectionModel,
} from "../sections/section-text";
import { pickTexts, saveSections } from "../sections/section-writes";
import { Visibility } from "../world-access/visibility";
import { AuditLedgerService } from "./audit-ledger.service";
import type { AuditContext } from "./audit.types";
import {
  captureRecord,
  type LedgerModel,
  recordNoun,
  type RecordSnapshot,
  recordRowOf,
  type Tx,
  updateRecordRow,
} from "./record-snapshot";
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
  version: Version;
  texts: Record<string, string | null>;
  sections: SectionPlan;
}

interface SectionPlan {
  /** The version's sections, with the words they had then. */
  restored: SecretSectionInput[];
  /** Those of them the record has, with other words. */
  reworded: SecretSectionInput[];
  /** Those of them deleted since. */
  returning: SecretSectionInput[];
  /** Sections of the restored texts that the version doesn't have. */
  removed: SecretSectionInput[];
}

const NO_SECTIONS: SectionPlan = {
  restored: [],
  reworded: [],
  returning: [],
  removed: [],
};

/** Puts a record's text back to how a history entry left it. */
@Injectable()
export class TextRestoreService {
  constructor(
    private ledger: AuditLedgerService,
    private prisma: PrismaService,
    private config: AppConfig,
  ) {}

  /**
   * What a restore of the entry would do to the record's secret sections now.
   * Refuses an entry that can't be restored, like restore. For authors only.
   */
  async preview(projectId: string, entryId: string): Promise<RestorePreview> {
    const { targetModel, targetId } = await this.ledger.findById(
      projectId,
      entryId,
    );
    const model = targetModel as LedgerModel;
    const { sections } = await this.prisma.$transaction(async (tx) => {
      const ref = { projectId, model, targetId };
      const current = await captureRecord(tx, ref, { dependents: false });
      return planRestore(tx, projectId, entryId, model, current);
    });
    return {
      sections: {
        reworded: sections.reworded.length,
        returning: sections.returning.length,
        removed: sections.removed.length,
      },
    };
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
      const plan = await planRestore(tx, projectId, entryId, model, before);
      const saved = isSectionModel(model)
        ? await this.saveSectionsOf(tx, model, plan)
        : { texts: {}, sectionsChanged: false };
      const stored = recordRowOf(before!);
      const data: Record<string, unknown> = { ...plan.texts, ...saved.texts };
      if (
        !saved.sectionsChanged &&
        Object.keys(data).every(
          (field) => (data[field] ?? null) === (stored[field] ?? null),
        )
      ) {
        throw new ConflictException("This version is the current text.");
      }
      if (model === "Scene" && "content" in data) {
        data.wordCount = countWords(String(data.content ?? ""));
      }
      await updateRecordRow(tx, model, targetId, data);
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

  /** Saves the plan's sections, and returns the texts to store with them. */
  private async saveSectionsOf(
    tx: Tx,
    model: SectionModel,
    { version, texts, sections }: RestorePlan,
  ) {
    const saved = await saveSections(tx, this.config, {
      projectId: version.projectId,
      model,
      recordId: version.targetId,
      sent: pickTexts(texts, sectionFieldsOf(model)),
      // Listed without a marker in the text, a section is deleted.
      sections: [...sections.restored, ...sections.removed].map(
        ({ id, field, body }) => ({ id, field, body }),
      ),
      writer: Visibility.all(),
    });
    await tx.knowledgeGrant.deleteMany({
      where: { sectionId: { in: sections.reworded.map(({ id }) => id) } },
    });
    return saved;
  }
}

/** Throws when the entry has no text to restore or `current` is gone. */
async function planRestore(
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
  const texts = Object.fromEntries(
    fields.map((field) => [field, view[field] ?? null]),
  );
  const sections = isSectionModel(model)
    ? await planSections(tx, model, version, texts, current)
    : NO_SECTIONS;
  return { version, texts, sections };
}

async function planSections(
  tx: Tx,
  model: SectionModel,
  version: Version,
  texts: Record<string, string | null>,
  current: RecordSnapshot,
): Promise<SectionPlan> {
  const sent = pickTexts(texts, sectionFieldsOf(model));
  const restored = await sectionsOfVersion(tx, model, version, sent);
  const stored = recordRowOf(current);
  const rows = (current.rows.textSection ??
    []) as unknown as SecretSectionInput[];
  const bodies = new Map(rows.map(({ id, body }) => [id, body]));
  const kept = new Set(restored.map((section) => section.id));
  return {
    restored,
    reworded: restored.filter(
      ({ id, body }) => bodies.has(id) && bodies.get(id) !== body,
    ),
    returning: restored.filter(({ id }) => !bodies.has(id)),
    removed: rows.filter(
      ({ id, field }) =>
        !kept.has(id) &&
        field in sent &&
        markerIds(stored[field] as string | null).includes(id),
    ),
  };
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
