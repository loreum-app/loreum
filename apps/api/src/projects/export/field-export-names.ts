import { randomUUID } from "crypto";
import type {
  BuiltInEntityType,
  FieldDefinition,
  TableColumn,
} from "@loreum/types";
import { lockRecord, type Tx } from "../../audit/record-snapshot";
import { WORLD_WAIT_MS } from "../../audit/audit-ledger.service";
import { whenWorldIsFree } from "../../common/database-conflicts";
import { BUILT_IN_ENTITY_TYPES } from "../../common/utils/built-in-entity-type";
import { readFieldSchema } from "../../entity-field-schemas/field-schema";
import type { PrismaService } from "../../prisma/prisma.service";
import { childColumns, sheetColumns } from "./game-data-sheets";
import { pascalName, shortHash } from "./game-data-tables";

/*
 * The names that custom fields have in the game data export (FieldExportName).
 * A game reads columns by name, so a name is given once and never changes.
 * Names are kept apart from the fields: whoever saves a type's fields sends
 * the whole list, and the previous release would drop what it doesn't know.
 */

type Cell = FieldDefinition | TableColumn;

interface StoredName {
  /** The table field whose column this is; "" for a field of the sheet. */
  tableKey: string;
  fieldKey: string;
  /** What the field's type adds, such as "Max"; part of the name. */
  suffix: string;
  name: string;
}

/**
 * What each column of a field adds to the field's name. A table field has no
 * column, and its one name is that of its table.
 */
export function suffixesOf(type: string): readonly string[] {
  switch (type) {
    case "pool":
      return ["Current", "Max"];
    case "calculated":
      return ["", "Text"];
    case "entity_ref":
      return ["Id"];
    default:
      return [""];
  }
}

/** The names of a type's fields and of the columns of its table fields. */
export class FieldNames {
  private readonly byField = new Map<string, StoredName[]>();

  constructor(
    /** A built-in type, or the id of one of the world's own. */
    private readonly typeKey: string,
    stored: readonly StoredName[],
  ) {
    for (const name of stored) this.add(name);
  }

  /** The names of a field's columns, in the order of suffixesOf. */
  of(tableKey: string, { key, type }: Cell): string[] {
    const stored = this.stored(tableKey, key);
    return suffixesOf(type).map(
      (suffix) => stored.find((name) => name.suffix === suffix)!.name,
    );
  }

  /**
   * Names the fields that have none, in their order, and returns the new
   * names. One that another field has or had gets a code from the key.
   */
  complete(fields: readonly FieldDefinition[]): StoredName[] {
    return [
      ...this.completeTable("", fields),
      ...fields.flatMap(({ type, key, columns = [] }) =>
        type === "table" ? this.completeTable(key, columns) : [],
      ),
    ];
  }

  private completeTable(tableKey: string, cells: readonly Cell[]) {
    const taken = new Set(this.reserved(tableKey));
    for (const names of this.byField.values()) {
      for (const stored of names) {
        if (stored.tableKey === tableKey) taken.add(stored.name.toLowerCase());
      }
    }
    const added: StoredName[] = [];
    for (const cell of cells) {
      const stored = this.stored(tableKey, cell.key);
      const missing = suffixesOf(cell.type).filter(
        (suffix) => !stored.some((name) => name.suffix === suffix),
      );
      if (!missing.length) continue;
      // After a change of type, the new columns are named like the old ones.
      const [plain = this.plain(tableKey, cell)] = stored
        .map(({ name, suffix }) => name.slice(0, name.length - suffix.length))
        .sort((a, b) => a.length - b.length);
      let base = plain;
      for (
        let attempt = 1;
        missing.some((suffix) => taken.has((base + suffix).toLowerCase()));
        attempt++
      ) {
        const code = attempt === 1 ? cell.key : `${cell.key} ${attempt}`;
        base = `${plain}_${shortHash(code)}`;
      }
      for (const suffix of missing) {
        const name = {
          tableKey,
          fieldKey: cell.key,
          suffix,
          name: base + suffix,
        };
        taken.add(name.name.toLowerCase());
        this.add(name);
        added.push(name);
      }
    }
    return added;
  }

  /** The name a field would have if no other had it. */
  private plain(tableKey: string, { key, type }: Pick<Cell, "key" | "type">) {
    const name = pascalName(key, "Field");
    const reserved = this.reserved(tableKey);
    return suffixesOf(type).some((suffix) =>
      reserved.has((name + suffix).toLowerCase()),
    )
      ? `${name}Field`
      : name;
  }

  /**
   * The columns the table has without any field. A column that a later version
   * of the export adds has to differ from every stored name.
   */
  private reserved(tableKey: string): ReadonlySet<string> {
    const columns = tableKey ? childColumns() : sheetColumns(this.typeKey);
    return new Set(columns.map(({ name }) => name.toLowerCase()));
  }

  private stored(tableKey: string, fieldKey: string): StoredName[] {
    return this.byField.get(JSON.stringify([tableKey, fieldKey])) ?? [];
  }

  private add(name: StoredName): void {
    const key = JSON.stringify([name.tableKey, name.fieldKey]);
    this.byField.set(key, [...(this.byField.get(key) ?? []), name]);
  }
}

/** Whether a name has a code; no field's plain name has an underscore. */
export const hasCode = (name: string) => name.includes("_");

/** The stored names of a world's fields, by type. */
export async function loadFieldNames(
  db: Tx,
  projectId: string,
): Promise<(typeKey: string) => FieldNames> {
  const byType = new Map<string, StoredName[]>();
  for (const { typeKey, ...name } of await db.fieldExportName.findMany({
    where: { projectId },
    orderBy: [{ typeKey: "asc" }, { id: "asc" }],
    select: {
      typeKey: true,
      tableKey: true,
      fieldKey: true,
      suffix: true,
      name: true,
    },
  })) {
    byType.set(typeKey, [...(byType.get(typeKey) ?? []), name]);
  }
  return (typeKey) => new FieldNames(typeKey, byType.get(typeKey) ?? []);
}

/**
 * Stores names for a type's fields that have none. The caller has locked the
 * type. Called before a change of the fields as well as after it, so that a
 * field the previous release added has its name before a newer one asks for it.
 */
export async function nameFields(
  tx: Tx,
  projectId: string,
  typeKey: string,
): Promise<void> {
  const fields = await storedFields(tx, projectId, typeKey);
  if (!fields.length) return;
  const names = (await loadFieldNames(tx, projectId))(typeKey);
  const added = names.complete(fields);
  if (!added.length) return;
  await tx.fieldExportName.createMany({
    data: added.map((name) => ({
      ...name,
      id: randomUUID(),
      projectId,
      typeKey,
      nameKey: name.name.toLowerCase(),
    })),
  });
}

async function storedFields(
  tx: Tx,
  projectId: string,
  typeKey: string,
): Promise<FieldDefinition[]> {
  const row = isBuiltIn(typeKey)
    ? await tx.entityFieldSchema.findUnique({
        where: { projectId_entityType: { projectId, entityType: typeKey } },
        select: { fieldSchema: true },
      })
    : await tx.itemType.findFirst({
        where: { projectId, id: typeKey },
        select: { fieldSchema: true },
      });
  return readFieldSchema(row?.fieldSchema);
}

const isBuiltIn = (typeKey: string): typeKey is BuiltInEntityType =>
  (BUILT_IN_ENTITY_TYPES as readonly string[]).includes(typeKey);

/** Names the fields of every type of a world that lack a name. */
export async function nameWorldFields(
  prisma: PrismaService,
  projectId: string,
): Promise<void> {
  const [namesOf, builtIn, custom] = await Promise.all([
    loadFieldNames(prisma, projectId),
    prisma.entityFieldSchema.findMany({ where: { projectId } }),
    prisma.itemType.findMany({ where: { projectId } }),
  ]);
  const types = [
    ...builtIn.map(({ entityType, fieldSchema }) => ({
      model: "EntityFieldSchema" as const,
      targetId: entityType as string,
      fieldSchema,
    })),
    ...custom.map(({ id, fieldSchema }) => ({
      model: "ItemType" as const,
      targetId: id,
      fieldSchema,
    })),
  ];
  for (const { model, targetId, fieldSchema } of types) {
    const fields = readFieldSchema(fieldSchema);
    if (!namesOf(targetId).complete(fields).length) continue;
    const name = () =>
      prisma.$transaction(async (tx) => {
        await lockRecord(tx, { projectId, model, targetId });
        await nameFields(tx, projectId, targetId);
      });
    await whenWorldIsFree(name, WORLD_WAIT_MS);
  }
}
