import { Prisma } from "../../generated/prisma/client";

/** New values for some columns of one row. A column left out is kept. */
export interface RowUpdate {
  key: string;
  values: Record<string, unknown>;
}

/**
 * Updates many rows of a table, with one statement for each set of columns
 * that the rows have in common. Prisma's own updates write one row each. Rows
 * whose key isn't in the table are skipped. Values are sent as JSON and take
 * the type of their column.
 *
 * `table`, `keyColumn`, and the names of the columns become part of the
 * statement, so they must never come from a request.
 */
export async function updateRows(
  db: Prisma.TransactionClient,
  {
    table,
    keyColumn,
    hasUpdatedAt,
  }: {
    table: string;
    keyColumn: string;
    /** Prisma sets this column in its own updates; the database doesn't. */
    hasUpdatedAt: boolean;
  },
  rows: readonly RowUpdate[],
): Promise<void> {
  const alike = new Map<string, RowUpdate[]>();
  for (const row of rows) {
    const columns = Object.keys(row.values).sort().join();
    const others = alike.get(columns);
    if (others) others.push(row);
    else alike.set(columns, [row]);
  }
  const name = (identifier: string) => Prisma.raw(`"${identifier}"`);
  for (const group of alike.values()) {
    const set = Object.keys(group[0]!.values).map(
      (column) => Prisma.sql`${name(column)} = given.${name(column)}`,
    );
    if (hasUpdatedAt) {
      set.push(
        Prisma.sql`"updatedAt" = ${new Date().toISOString()}::timestamp`,
      );
    }
    if (!set.length) continue;
    const given = group.map(({ key, values }) => ({
      ...values,
      [keyColumn]: key,
    }));
    await db.$executeRaw`
      UPDATE ${name(table)} AS stored SET ${Prisma.join(set)}
      FROM json_populate_recordset(
        NULL::${name(table)}, ${JSON.stringify(given)}::json) AS given
      WHERE stored.${name(keyColumn)} = given.${name(keyColumn)}`;
  }
}
