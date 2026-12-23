"use client";

import Link from "next/link";
import { Users } from "lucide-react";
import type { MyWorldMembership } from "@loreum/types";
import { playedAtTable, roleLabel, withArticle } from "@/lib/members";
import { useOptionalBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import { RecentCommentsSection } from "@/components/comments/recent-comments-section";
import { MyNotesSection } from "@/components/notes/my-notes-section";
import { SessionNotesSection } from "@/components/notes/session-notes-section";

/**
 * A player's home page in a world, and what an author sees there while
 * viewing the world as a player: the world's introduction, their
 * characters, session notes, their notes, and recent comments, each its own
 * section component.
 */
export function PlayerHome({ membership }: { membership: MyWorldMembership }) {
  return (
    <div className="mx-auto max-w-3xl space-y-8 p-4 md:p-6">
      <WorldIntro membership={membership} />
      <MyCharacters membership={membership} />
      {playedAtTable(membership.world.kind) && (
        <SessionNotesSection
          projectSlug={membership.world.slug}
          kind={membership.world.kind}
        />
      )}
      <MyNotesSection
        projectSlug={membership.world.slug}
        kind={membership.world.kind}
        previewedPlayer={membership.viewingAs?.name ?? null}
      />
      <RecentCommentsSection
        projectSlug={membership.world.slug}
        kind={membership.world.kind}
      />
    </div>
  );
}

function WorldIntro({ membership }: { membership: MyWorldMembership }) {
  const { world } = membership;
  const role = roleLabel(world.kind, membership.role);
  return (
    <div>
      <div className="eyebrow text-muted-foreground">
        You&apos;re {withArticle(role)} in
      </div>
      <h1 className="mt-1">{world.name}</h1>
      {world.description && (
        <p className="mt-2 text-sm text-muted-foreground">
          {world.description}
        </p>
      )}
    </div>
  );
}

/**
 * The player's assigned characters, which they can edit. Readers
 * usually have none, so the section shows for them only when they do.
 */
function MyCharacters({ membership }: { membership: MyWorldMembership }) {
  const { world, characters } = membership;
  const iconColor = useOptionalBuiltInTypeColors()?.colors?.CHARACTER ?? null;
  if (!playedAtTable(world.kind) && characters.length === 0) return null;
  return (
    <section aria-labelledby="my-characters">
      <h2 id="my-characters" className="eyebrow mb-3 text-muted-foreground">
        My characters
      </h2>
      {characters.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {world.ownerName} hasn&apos;t assigned you a character yet.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {characters.map((c) => (
            <li key={c.id}>
              <Link
                href={`/projects/${world.slug}/entities/characters/${c.slug}`}
                className="flex items-center gap-3 rounded-lg border bg-card p-4 font-medium transition-colors hover:border-foreground/20"
              >
                <Users
                  aria-hidden
                  className="size-5 shrink-0 text-muted-foreground"
                  style={iconColor ? { color: iconColor } : undefined}
                />
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
