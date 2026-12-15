import type { LedgerWriter } from "../audit/audit-ledger.service";
import type { Tx } from "../audit/record-snapshot";

/**
 * Resolves tag names to ids, creating the tags that do not exist yet. Each
 * tag it creates gets its own history entry, as a tag created on its own
 * does, so History lists it and an incremental export sends it.
 */
export async function resolveTagNames(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  names?: string[],
): Promise<string[]> {
  const wanted = [
    ...new Set((names ?? []).map((n) => n.trim()).filter(Boolean)),
  ];
  if (!wanted.length) return [];
  const existing = await tx.tag.findMany({
    where: { projectId, name: { in: wanted } },
    select: { name: true },
  });
  const known = new Set(existing.map((t) => t.name));
  const missing = wanted.filter((n) => !known.has(n));
  if (missing.length) {
    // Skips a name another request created meanwhile; only the tags this
    // call inserted come back, so each is recorded once.
    const created = await tx.tag.createManyAndReturn({
      data: missing.map((name) => ({ projectId, name })),
      skipDuplicates: true,
      select: { id: true },
    });
    for (const tag of created) {
      await ledger.record({
        projectId,
        operation: "CREATE",
        model: "Tag",
        targetId: tag.id,
      });
    }
  }
  const tags = await tx.tag.findMany({
    where: { projectId, name: { in: wanted } },
    select: { id: true },
  });
  return tags.map((t) => t.id);
}
