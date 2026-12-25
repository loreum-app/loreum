import pg from "pg";
import { expect } from "vitest";

/** How many queries the transaction that writes a history entry sends. */
export async function queriesOfWrite(
  write: () => Promise<unknown>,
): Promise<number> {
  const send = pg.Client.prototype.query;
  const open = new Map<pg.Client, string[]>();
  let found: string[] = [];
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    const [query] = args as [string | { text: string }];
    const text = typeof query === "string" ? query : query.text;
    if (/^BEGIN/i.test(text)) open.set(this, []);
    open.get(this)?.push(text);
    if (/^COMMIT/i.test(text)) {
      const sent = open.get(this) ?? [];
      if (
        sent.some((sql) => /^INSERT INTO "public"."ledger_entries"/.test(sql))
      ) {
        found = sent;
      }
      open.delete(this);
    }
    return Reflect.apply(send, this, args) as unknown;
  } as typeof send;
  try {
    await write();
  } finally {
    pg.Client.prototype.query = send;
  }
  expect(found.length).toBeGreaterThan(0);
  return found.length;
}
