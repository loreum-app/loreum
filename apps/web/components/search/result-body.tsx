"use client";

import type { NoteAudience, QuestStatus, SearchResult } from "@loreum/types";
import { RecordKindIcon } from "@/components/record-kind-icon";
import { noteAudienceLabel } from "@/lib/comments";
import { useProject } from "@/lib/project-context";
import { QUEST_STATUS_LABELS } from "@/lib/quests/list";
import { countKeyOf, resultKindName } from "@/lib/search/result-links";
import { cn } from "@/lib/utils";
import { MarkedText } from "./marked-text";

/** What tells the result from others of its kind, or null. */
function useDetail(result: SearchResult): string | null {
  const { project } = useProject();
  const { detail } = result;
  if (!detail) return null;
  switch (result.kind) {
    // The kind already names an entity's type.
    case "entity":
      return null;
    case "timeline":
      // The date, without how significant the event is.
      return detail.split(" · ").slice(0, -1).join(" · ") || null;
    case "quest":
      return QUEST_STATUS_LABELS[detail as QuestStatus] ?? null;
    case "note":
      return noteAudienceLabel(project.kind, detail as NoteAudience);
    default:
      return detail;
  }
}

/** A search result's icon, name, kind, and the text that matched. */
export function ResultBody({
  result,
  excerptClassName,
}: {
  result: SearchResult;
  excerptClassName?: string;
}) {
  const detail = useDetail(result);
  return (
    <>
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border bg-muted">
        <RecordKindIcon kind={countKeyOf(result)} itemType={result.itemType} />
      </span>
      <span className="block min-w-0 flex-1">
        <span className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            <MarkedText text={result.name} marks={result.marks?.name} />
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {resultKindName(result)}
          </span>
        </span>
        {(result.matchedName || detail) && (
          <span className="block truncate text-xs text-muted-foreground">
            {result.matchedName && (
              <>
                Also called{" "}
                <MarkedText
                  text={result.matchedName}
                  marks={result.marks?.matchedName}
                />
              </>
            )}
            {result.matchedName && detail && " · "}
            {detail}
          </span>
        )}
        {result.excerpt && (
          <span
            className={cn(
              "text-xs leading-relaxed text-muted-foreground",
              excerptClassName,
            )}
          >
            <MarkedText text={result.excerpt} marks={result.marks?.excerpt} />
          </span>
        )}
      </span>
    </>
  );
}
