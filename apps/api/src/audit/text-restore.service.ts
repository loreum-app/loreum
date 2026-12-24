import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { countWords } from "@loreum/references";
import type { SecretSectionInput } from "@loreum/types";
import { AppConfig } from "../config/app.config";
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
  type LedgerModel,
  recordNoun,
  type RecordSnapshot,
  recordRowOf,
  type Tx,
  updateRecordRow,
} from "./record-snapshot";
import { sectionDigests, textsOfVersion } from "./version-texts";
import { textDigest } from "./view-text";

interface Version {
  projectId: string;
  targetId: string;
  beforeData: unknown;
  afterData: unknown;
  createdAt: Date;
  lastChangedAt: Date | null;
}

/** Puts a record's text back to how a history entry left it. */
@Injectable()
export class TextRestoreService {
  constructor(
    private ledger: AuditLedgerService,
    private config: AppConfig,
  ) {}

  /**
   * Restores the texts an entry changed (see textsOfVersion), with their
   * secret sections, as a new change; everything else about the record stays.
   * For authors only: the texts can hold sections no player may know of.
   * Returns the new history entry.
   *
   * Restoring shows a section's words to nobody who couldn't read them: one
   * deleted since comes back shared with nobody, and one whose words change
   * is taken back from whoever it was shared with after the version was
   * written. Undoing the restore shares it with them again.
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
      if (!before) {
        throw new ConflictException(
          `This version can't be restored: the ${recordNoun(model)} no longer exists.`,
        );
      }

      const view = version.afterData as Record<string, string | null>;
      const texts = Object.fromEntries(
        fields.map((field) => [field, view[field] ?? null]),
      );
      const saved = isSectionModel(model)
        ? await this.restoreSections(tx, model, version, texts, before)
        : { texts: {}, sectionsChanged: false };
      const stored = recordRowOf(before);
      const data: Record<string, unknown> = { ...texts, ...saved.texts };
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

  /** Restores the sections of the version's texts, and returns those texts to store. */
  private async restoreSections(
    tx: Tx,
    model: SectionModel,
    version: Version,
    texts: Record<string, string | null>,
    before: RecordSnapshot,
  ) {
    const sent = pickTexts(texts, sectionFieldsOf(model));
    const restored = await sectionsOfVersion(tx, model, version, sent);
    const stored = recordRowOf(before);
    const current = (before.rows.textSection ??
      []) as unknown as SecretSectionInput[];
    const kept = new Set(restored.map((section) => section.id));
    // Listed without a marker in the text, a section is deleted.
    const removed = current.filter(
      ({ id, field }) =>
        !kept.has(id) &&
        field in sent &&
        markerIds(stored[field] as string | null).includes(id),
    );
    const saved = await saveSections(tx, this.config, {
      projectId: version.projectId,
      model,
      recordId: version.targetId,
      sent,
      sections: [...restored, ...removed].map(({ id, field, body }) => ({
        id,
        field,
        body,
      })),
      writer: Visibility.all(),
    });
    const bodies = new Map(current.map(({ id, body }) => [id, body]));
    const reworded = restored.filter(
      ({ id, body }) => bodies.has(id) && bodies.get(id) !== body,
    );
    await tx.knowledgeGrant.deleteMany({
      where: {
        sectionId: { in: reworded.map((section) => section.id) },
        createdAt: { gt: version.lastChangedAt ?? version.createdAt },
      },
    });
    return saved;
  }
}

/**
 * The secret sections of a version's texts. Its view keeps only a digest of a
 * section's words, so the words are found where they are still kept: in the
 * record, or in what a later change of them replaced (its restore data). The
 * digest tells the version's words from any others the section had.
 */
async function sectionsOfVersion(
  tx: Tx,
  model: SectionModel,
  { projectId, targetId, afterData }: Version,
  texts: Record<string, string | null>,
): Promise<SecretSectionInput[]> {
  const digests = new Set(sectionDigests(afterData));
  // Without any section, a marker in the text is one of no section, which
  // saving the text removes.
  if (!digests.size) return [];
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
  const bodies = new Map(
    candidates
      .filter(({ body }) => digests.has(textDigest(body)))
      .map(({ id, body }) => [id, body]),
  );
  return [...wanted].map(([id, field]) => {
    const body = bodies.get(id);
    if (body === undefined) {
      throw new ConflictException(
        "This version can't be restored: the words of one of its secret sections are no longer in the history.",
      );
    }
    return { id, field, body };
  });
}
