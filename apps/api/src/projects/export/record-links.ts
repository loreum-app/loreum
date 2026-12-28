import { familyMeaning, type FamilyMeaning } from "@loreum/references";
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

/** The family tree reads the labels of no other relationship. */
const betweenCharacters = {
  kind: "general",
  sourceEntity: { type: "CHARACTER" },
  targetEntity: { type: "CHARACTER" },
} as const;

const FAMILIES = {
  parent: "Parent",
  adoptive_parent: "AdoptiveParent",
  step_parent: "StepParent",
  foster_parent: "FosterParent",
  other_parent: "OtherParent",
  child: "Child",
  adoptive_child: "AdoptiveChild",
  step_child: "StepChild",
  foster_child: "FosterChild",
  other_child: "OtherChild",
  partner: "Partner",
  sibling: "Sibling",
} as const satisfies Record<FamilyMeaning, string>;

/**
 * The rows of RecordLinks: relationships that say what needs what or what is
 * strong against what, and those the family tree shows.
 */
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
        OR: [{ meaning: { not: null } }, betweenCharacters],
        ...(!secrets && { secret: false }),
      },
      orderBy: { id: "asc" },
      take: BATCH,
      select: {
        id: true,
        sourceEntityId: true,
        targetEntityId: true,
        kind: true,
        meaning: true,
        family: true,
        label: true,
        targetLabel: true,
        description: true,
        secret: true,
        sourceEntity: { select: { type: true } },
        targetEntity: { select: { type: true } },
      },
    }),
  );
  for await (const batch of batches) {
    yield batch
      .filter((row) => ![row.sourceEntityId, row.targetEntityId].some(isSecret))
      .flatMap((row) => {
        const inTree =
          row.kind === "general" &&
          row.sourceEntity.type === "CHARACTER" &&
          row.targetEntity.type === "CHARACTER";
        const family = inTree ? familyMeaning(row) : null;
        if (!row.meaning && !family) return [];
        return [
          {
            Name: row.id,
            FromId: row.sourceEntityId,
            ToId: row.targetEntityId,
            Kind: row.meaning ? KINDS[row.meaning] : "Family",
            Family: family ? FAMILIES[family] : "",
            Label: row.label,
            Note: text(row.description),
            Secret: row.secret,
          },
        ];
      });
  }
}
