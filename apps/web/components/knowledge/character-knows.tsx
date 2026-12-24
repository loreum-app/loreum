"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { WorkspaceSection } from "@/components/workspace/section";
import { api, ApiError } from "@/lib/api";
import type { CharacterKnowledgeItem, KnowledgeKind } from "@loreum/types";
import { plainExcerpt } from "@/lib/comments";
import { useMembership } from "@/lib/membership-context";
import { useCanAuthor, useWorldKind } from "@/lib/project-context";
import { playedAtTable } from "@/lib/members";
import { entityPath } from "@/lib/references";

const KIND_LABELS: Record<KnowledgeKind, string> = {
  entity: "Record",
  lore: "Lore",
  event: "Event",
  era: "Era",
  relationship: "Relationship",
  name: "Other name",
  status: "Status",
  quest: "Quest",
  section: "Secret section",
};

function hrefOf(
  projectSlug: string,
  { kind, record }: CharacterKnowledgeItem,
): string | null {
  const base = `/projects/${projectSlug}`;
  if (record?.model === "Entity" && record.slug) {
    return entityPath(
      projectSlug,
      record.entityType,
      record.itemTypeSlug,
      record.slug,
    );
  }
  if (record?.model === "LoreArticle" && record.slug) {
    return `${base}/lore/${record.slug}`;
  }
  if (record?.model === "Quest" && record.slug) {
    return `${base}/quests/${record.slug}`;
  }
  if (record?.model === "TimelineEvent" || kind === "event" || kind === "era") {
    return `${base}/timeline`;
  }
  return kind === "relationship" ? `${base}/relationships` : null;
}

/**
 * The secrets a character knows, in story order, for authors. A player or
 * reader never sees the section, nor an author viewing the world as one: the
 * membership is the player's then. It is only for reading, so an author keeps
 * it in a read-only world, where the API answers them as before.
 */
export function CharacterKnows({
  projectSlug,
  characterId,
  characterName,
}: {
  projectSlug: string;
  characterId: string;
  characterName: string;
}) {
  const membership = useMembership();
  if (membership === null || membership.role === "PLAYER") return null;
  return (
    <Knows
      key={characterId}
      projectSlug={projectSlug}
      characterId={characterId}
      characterName={characterName}
    />
  );
}

function Knows({
  projectSlug,
  characterId,
  characterName,
}: {
  projectSlug: string;
  characterId: string;
  characterName: string;
}) {
  const worldKind = useWorldKind();
  const canAuthor = useCanAuthor();
  const [items, setItems] = useState<CharacterKnowledgeItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    api<CharacterKnowledgeItem[]>(
      `/projects/${projectSlug}/knowledge/characters/${characterId}`,
    ).then(
      (loaded) => {
        if (!current) return;
        setItems(loaded);
        setError(null);
      },
      (err: unknown) => {
        if (!current) return;
        setError(
          err instanceof ApiError
            ? `Couldn't load what ${characterName} knows: ${err.message}`
            : `Couldn't load what ${characterName} knows. Check your connection.`,
        );
      },
    );
    return () => {
      current = false;
    };
  }, [projectSlug, characterId, characterName, attempt]);

  const table = worldKind !== null && playedAtTable(worldKind);
  return (
    <WorkspaceSection title="Knows" icon={KeyRound} count={items?.length}>
      {error ? (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </Button>
        </div>
      ) : items === null ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {characterName} knows no secrets yet.
          {canAuthor &&
            ` Edit something secret and add ${characterName} under “Who knows this?”.`}
        </p>
      ) : (
        <ol className="divide-y">
          {items.map((item) => {
            const href = hrefOf(projectSlug, item);
            // A section is called by its first words, which are Markdown.
            const label =
              item.kind === "section" ? plainExcerpt(item.label) : item.label;
            const owner =
              item.record && item.record.name !== item.label
                ? `${KIND_LABELS[item.kind]}, ${item.record.name}`
                : KIND_LABELS[item.kind];
            return (
              <li
                key={`${item.kind}/${item.id}`}
                className="space-y-0.5 py-2.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="min-w-0 text-sm font-medium break-words">
                    {href ? (
                      <Link
                        href={href}
                        className="underline decoration-signal/60 underline-offset-[3px]"
                      >
                        {label}
                      </Link>
                    ) : (
                      label
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">{owner}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {item.from ? `From ${item.from.label}` : "From the start"}
                  {table && !item.active && ", after the players' present"}
                </p>
                {item.note && <p className="text-sm">{item.note}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </WorkspaceSection>
  );
}
