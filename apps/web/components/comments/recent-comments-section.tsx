"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { RecentCommentView, WorldKind } from "@loreum/types";
import { api } from "@/lib/api";
import { commentAudienceLabel, plainExcerpt, recordHref } from "@/lib/comments";
import { SignalPanel } from "@/components/signal-panel";

/** How many comments the home page shows. */
const RECENT_LIMIT = 10;

/** The newest comments the viewer can read, for the world's home page. */
export function RecentCommentsSection({
  projectSlug,
  kind,
}: {
  projectSlug: string;
  kind: WorldKind;
}) {
  const [comments, setComments] = useState<RecentCommentView[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    api<RecentCommentView[]>(
      `/projects/${projectSlug}/comments/recent?limit=${RECENT_LIMIT}`,
    ).then(
      (loaded) => current && setComments(loaded),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [projectSlug]);

  return (
    <SignalPanel label="Recent comments">
      {failed ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          The comments couldn&apos;t be loaded.
        </p>
      ) : comments === null ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">Loading...</p>
      ) : comments.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          Nobody has commented yet.
        </p>
      ) : (
        <ul className="divide-y">
          {comments.map((c) => (
            <li key={c.id} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-medium">{c.author.name}</span>
                <span className="text-muted-foreground">on</span>
                <Link
                  href={recordHref(projectSlug, c.target)}
                  className="underline decoration-signal/60 underline-offset-[3px]"
                >
                  {c.target.name}
                </Link>
                {c.audience === "AUTHORS" && (
                  <span className="rounded-md bg-muted px-2 py-0.5 text-xs">
                    {commentAudienceLabel(kind, "AUTHORS")}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-muted-foreground">
                {plainExcerpt(c.body)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </SignalPanel>
  );
}
