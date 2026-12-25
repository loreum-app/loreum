import type { RelationshipMeaning } from "@loreum/types";
import type { Tx } from "../../audit/record-snapshot";
import type { StoryContext } from "./game-data-story";
import type { GameRow } from "./game-data-tables";
import { pages } from "./pages";

const BATCH = 500;

const KINDS = {
  needs: "Needs",
  strong_against: "StrongAgainst",
} as const satisfies Record<RelationshipMeaning, string>;

/** The rows of RecordLinks: relationships with a meaning. */
export async function* recordLinkRows(
  tx: Tx,
  projectId: string,
  { secrets, isSecret, text }: StoryContext,
): AsyncGenerator<GameRow[]> {
  const batches = pages(BATCH, (after) =>
    tx.relationship.findMany({
      where: {
        projectId,
        id: { gt: after },
        meaning: { not: null },
        ...(!secrets && { secret: false }),
      },
      orderBy: { id: "asc" },
      take: BATCH,
      select: {
        id: true,
        sourceEntityId: true,
        targetEntityId: true,
        meaning: true,
        label: true,
        description: true,
        secret: true,
      },
    }),
  );
  for await (const batch of batches) {
    yield batch
      .filter((row) => ![row.sourceEntityId, row.targetEntityId].some(isSecret))
      .map((row) => ({
        Name: row.id,
        FromId: row.sourceEntityId,
        ToId: row.targetEntityId,
        Kind: KINDS[row.meaning!],
        Label: row.label,
        Note: text(row.description),
        Secret: row.secret,
      }));
  }
}
