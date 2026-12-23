import { BadRequestException } from "@nestjs/common";
import type { BuiltInEntityType } from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import { BUILT_IN_TYPE_PLURALS } from "../common/utils/built-in-entity-type";
import { BUILT_IN_REF_TYPES, type LinkCell } from "./field-schema";

/**
 * Refuses a table link cell that names a record of another type than its
 * column's, so a formula such as `weapon.dps` reads the fields it expects.
 * Cells hold entity ids of the world (checked before). A column whose custom
 * type was deleted since links to any record, as its picker does.
 */
export async function assertLinkCellTypes(
  db: Prisma.TransactionClient,
  projectId: string,
  cells: readonly LinkCell[],
): Promise<void> {
  if (!cells.length) return;
  const customTypeIds = [
    ...new Set(
      cells
        .map((cell) => cell.entityTypeId)
        .filter((id) => !BUILT_IN_REF_TYPES.includes(id)),
    ),
  ];
  const [entities, customTypes] = await Promise.all([
    db.entity.findMany({
      where: { projectId, id: { in: [...new Set(cells.map((c) => c.ref))] } },
      select: {
        id: true,
        name: true,
        type: true,
        item: { select: { itemTypeId: true } },
      },
    }),
    customTypeIds.length
      ? db.itemType.findMany({
          where: { projectId, id: { in: customTypeIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const byId = new Map(entities.map((e) => [e.id, e]));
  const typeNames = new Map<string, string>([
    ...BUILT_IN_REF_TYPES.map(
      (type) =>
        [type, BUILT_IN_TYPE_PLURALS[type as BuiltInEntityType]] as const,
    ),
    ...customTypes.map((type) => [type.id, type.name] as const),
  ]);
  const problems: string[] = [];
  for (const cell of cells) {
    const typeName = typeNames.get(cell.entityTypeId);
    const entity = byId.get(cell.ref);
    if (!typeName || !entity) continue;
    const matches = BUILT_IN_REF_TYPES.includes(cell.entityTypeId)
      ? entity.type === cell.entityTypeId
      : entity.item?.itemTypeId === cell.entityTypeId;
    if (!matches) {
      problems.push(
        `${cell.label} links only to ${typeName}, and ${entity.name} isn't one`,
      );
    }
  }
  if (problems.length) {
    throw new BadRequestException(
      `Invalid custom fields: ${[...new Set(problems)].join("; ")}.`,
    );
  }
}
