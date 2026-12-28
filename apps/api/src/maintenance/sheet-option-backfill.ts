import { formulaInputs } from "@loreum/references";
import { markHistoryIncomplete } from "../audit/history-rows";
import {
  EntityType,
  Prisma,
  type PrismaClient,
} from "../../generated/prisma/client";

/**
 * Converts the number options of 0.12 sheets in stored field schemas to the
 * ones that replaced them in 0.13.0, the way the 5e template did:
 *
 * - `signed` becomes `format: "signed"`.
 * - `abilityModifier` becomes `display: "box"` with a `boxNote` naming a new
 *   calculated field, placed after the score, with the formula
 *   floor((score - 10) / 2). The new field has the score's section,
 *   placement, and kind, so it shows to the same readers.
 *
 * An option set to false is dropped. Schemas without either option, and
 * every record's values, are left alone. A formula can't read a field whose
 * key starts with a digit or holds a character other than a letter, digit,
 * or underscore, so an ability score with such a key keeps its option and is
 * returned in `unconverted`.
 *
 * Run it once 0.12 has stopped serving: 0.12 doesn't know the new options
 * and refuses to save a schema with a calculated field. Each batch is one
 * short transaction that locks its schemas and reads them again, so an
 * author's save at the same time is neither lost nor overwritten. Safe to
 * run again: a converted schema no longer matches.
 *
 * Like the other backfills it writes no history entries: history entries are
 * attributed to a person or a connected app, and undoing one would bring
 * back options that 0.13.0 refuses. Undoing a schema change made before the
 * conversion does bring them back; run it again to convert them.
 */
export async function backfillSheetOptions(
  prisma: PrismaClient,
  options: {
    /** Write the changes. Without it, the run only counts them. */
    apply: boolean;
    batchSize?: number;
    onBatch?: (progress: SheetOptionResult) => void;
  },
): Promise<SheetOptionResult> {
  const batchSize = options.batchSize ?? 100;
  const total: SheetOptionResult = {
    schemas: 0,
    abilityScores: 0,
    signedNumbers: 0,
    unconverted: [],
  };

  /** Counts a stored schema's changes; returns the new schema if it changes. */
  const convert = (
    projectId: string,
    type: string,
    stored: Prisma.JsonValue,
  ): Prisma.InputJsonValue | null => {
    const result = convertSheetOptions(stored);
    total.unconverted.push(
      ...result.unconvertedKeys.map((key) => ({ projectId, type, key })),
    );
    if (!result.changed) return null;
    total.schemas += 1;
    total.abilityScores += result.abilityScores;
    total.signedNumbers += result.signedNumbers;
    return result.fields as Prisma.InputJsonValue;
  };

  const builtIn = await prisma.$queryRaw<BuiltInKey[]>`
    SELECT "projectId", "entityType"::text AS "entityType"
    FROM "entity_field_schemas" WHERE ${USES_OLD_OPTIONS}
    ORDER BY "projectId", "entityType"`;
  for (const batch of inBatches(builtIn, batchSize)) {
    await prisma.$transaction(async (tx) => {
      for (const { projectId, entityType } of batch) {
        const [row] = await tx.$queryRaw<{ fieldSchema: Prisma.JsonValue }[]>`
          SELECT "fieldSchema" FROM "entity_field_schemas"
          WHERE "projectId" = ${projectId}
            AND "entityType" = ${entityType}::"EntityType"
          FOR UPDATE`;
        const fieldSchema =
          row && convert(projectId, entityType, row.fieldSchema);
        if (!fieldSchema || !options.apply) continue;
        await tx.entityFieldSchema.update({
          where: { projectId_entityType: { projectId, entityType } },
          data: { fieldSchema },
        });
        await markHistoryIncomplete(tx, [projectId]);
      }
    });
    options.onBatch?.({ ...total });
  }

  const custom = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "item_types" WHERE ${USES_OLD_OPTIONS} ORDER BY "id"`;
  for (const batch of inBatches(custom, batchSize)) {
    await prisma.$transaction(async (tx) => {
      for (const { id } of batch) {
        const [row] = await tx.$queryRaw<
          { projectId: string; slug: string; fieldSchema: Prisma.JsonValue }[]
        >`
          SELECT "projectId", "slug", "fieldSchema" FROM "item_types"
          WHERE "id" = ${id} FOR UPDATE`;
        const fieldSchema =
          row && convert(row.projectId, row.slug, row.fieldSchema);
        if (!fieldSchema || !options.apply) continue;
        await tx.itemType.update({ where: { id }, data: { fieldSchema } });
        await markHistoryIncomplete(tx, [row.projectId]);
      }
    });
    options.onBatch?.({ ...total });
  }
  return total;
}

export interface SheetOptionResult {
  /** Schemas converted, or that a dry run would convert. */
  schemas: number;
  /** Ability scores given a box and a calculated modifier. */
  abilityScores: number;
  /** Numbers given the signed format. */
  signedNumbers: number;
  /** Ability scores left as they are because a formula can't read their key. */
  unconverted: {
    projectId: string;
    /** The built-in type, or the custom type's slug. */
    type: string;
    key: string;
  }[];
}

interface BuiltInKey {
  projectId: string;
  entityType: EntityType;
}

/** A field of the schema has the option itself, not a value that reads like it. */
const USES_OLD_OPTIONS = Prisma.sql`jsonb_path_exists(
  "fieldSchema", '$[*] ? (exists(@.abilityModifier) || exists(@.signed))')`;

function inBatches<T>(rows: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, i) =>
    rows.slice(i * size, (i + 1) * size),
  );
}

/** Longest field key and label a schema can hold (see FieldDefinitionDto). */
const MAX_KEY = 64;
const MAX_LABEL = 100;

type StoredField = Record<string, unknown>;

/** A schema's fields converted, and how many of each option they had. */
function convertSheetOptions(schema: unknown) {
  const stored: unknown[] = Array.isArray(schema) ? schema : [];
  const keys = new Set(stored.map((field) => (field as StoredField)?.key));
  const unconvertedKeys: string[] = [];
  let changed = false;
  let abilityScores = 0;
  let signedNumbers = 0;

  const fields = stored.flatMap((entry): unknown[] => {
    if (
      entry === null ||
      typeof entry !== "object" ||
      !("abilityModifier" in entry || "signed" in entry)
    ) {
      return [entry];
    }
    const { abilityModifier, signed, ...field } = entry as StoredField;
    const isNumber = field.type === "number";
    if (isNumber && abilityModifier === true) {
      const key = String(field.key);
      const formula = `floor((${key} - 10) / 2)`;
      const inputs = formulaInputs(formula);
      if (inputs.length !== 1 || inputs[0] !== key) {
        unconvertedKeys.push(key);
        return [entry];
      }
      changed = true;
      abilityScores += 1;
      const boxNote = freeKey(`${key}_modifier`, keys);
      return [
        { ...field, display: "box", boxNote },
        {
          key: boxNote,
          label: `${String(field.label)} modifier`.slice(0, MAX_LABEL),
          type: "calculated",
          formula,
          format: "signed",
          ...(field.section !== undefined && { section: field.section }),
          ...(field.placement !== undefined && { placement: field.placement }),
          ...(field.kind !== undefined && { kind: field.kind }),
        },
      ];
    }
    changed = true;
    if (!isNumber || signed !== true) return [field];
    signedNumbers += 1;
    return [{ ...field, format: "signed" }];
  });
  return { fields, changed, abilityScores, signedNumbers, unconvertedKeys };
}

/** `wanted`, or with "_2", "_3", and so on when a field has it; then taken. */
function freeKey(wanted: string, taken: Set<unknown>): string {
  let key = wanted.slice(0, MAX_KEY);
  for (let n = 2; taken.has(key); n += 1) {
    const suffix = `_${n}`;
    key = `${wanted.slice(0, MAX_KEY - suffix.length)}${suffix}`;
  }
  taken.add(key);
  return key;
}
