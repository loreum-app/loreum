"use client";

import { useEffect, useState } from "react";
import type { CommentTargetModel, MyWorldMembership } from "@loreum/types";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { WikiSection } from "@/components/wiki/parts";
import { CommentPanel } from "./comment-panel";

/**
 * The comments section of a wiki page, for signed-in members of the world.
 * Anyone else, including visitors who aren't signed in, sees nothing: the
 * membership request answers 404 for them, as it does while collaboration
 * is off.
 */
export function WikiComments({
  worldSlug,
  targetModel,
  targetId,
}: {
  worldSlug: string;
  targetModel: CommentTargetModel;
  targetId: string;
}) {
  const { user, loading } = useAuth();
  const [membership, setMembership] = useState<MyWorldMembership | null>(null);

  useEffect(() => {
    if (loading || !user) return;
    let current = true;
    api<MyWorldMembership>(`/projects/${worldSlug}/members/me`).then(
      (mine) => current && setMembership(mine),
      () => current && setMembership(null),
    );
    return () => {
      current = false;
    };
  }, [worldSlug, user, loading]);

  if (!user || !membership) return null;
  return (
    <WikiSection id="comments" title="Comments">
      <CommentPanel
        projectSlug={worldSlug}
        kind={membership.world.kind}
        targetModel={targetModel}
        targetId={targetId}
        place="wiki"
      />
    </WikiSection>
  );
}
