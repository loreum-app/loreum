"use client";

import Link from "next/link";
import type { MyWorldMembership } from "@loreum/types";
import { buttonVariants } from "@loreum/ui/button";
import { roleLabel, withArticle } from "@/lib/members";
import { SignalPanel } from "@/components/signal-panel";
import { RecentCommentsSection } from "@/components/comments/recent-comments-section";
import { MyNotesSection } from "@/components/notes/my-notes-section";
import { SessionNotesSection } from "@/components/notes/session-notes-section";

/**
 * What a player sees in a world. The API keeps players out of the workspace
 * until it can limit what they read to what isn't secret, so this page shows
 * their membership and characters only.
 */
export function PlayerHome({ membership }: { membership: MyWorldMembership }) {
  const { world, characters } = membership;
  const role = roleLabel(world.kind, membership.role);
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-10">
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

      {world.kind === "GAME" && (
        <SignalPanel label="My characters">
          {characters.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">
              {world.ownerName} hasn&apos;t assigned you a character yet.
            </p>
          ) : (
            <ul className="divide-y">
              {characters.map((c) => (
                <li key={c.id} className="px-4 py-3 font-medium">
                  {c.name}
                </li>
              ))}
            </ul>
          )}
        </SignalPanel>
      )}

      {world.kind === "GAME" && (
        <SessionNotesSection projectSlug={world.slug} kind={world.kind} />
      )}
      <MyNotesSection projectSlug={world.slug} kind={world.kind} />
      <RecentCommentsSection projectSlug={world.slug} kind={world.kind} />

      <div className="rounded-lg border border-l-2 border-l-signal bg-signal/5 px-4 py-3 text-sm">
        {`Loreum doesn't open worlds to ${role.toLowerCase()}s yet. When it does, you'll read everything here that isn't marked secret${world.kind === "GAME" ? ", and edit your characters" : ""}. You don't need to do anything; this page will change.`}
      </div>

      <Link href="/projects" className={buttonVariants({ variant: "outline" })}>
        Back to your worlds
      </Link>
    </div>
  );
}
