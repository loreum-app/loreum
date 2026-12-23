"use client";

import { MessageSquare } from "lucide-react";
import type { CommentTargetModel } from "@loreum/types";
import { WorkspaceSection } from "@/components/workspace/section";
import { useMembership } from "@/lib/members";
import { CommentPanel } from "./comment-panel";

/**
 * The comments section of a workspace record page. Shown while
 * collaboration is on, when the world has a membership for the viewer.
 */
export function WorkspaceComments({
  projectSlug,
  targetModel,
  targetId,
}: {
  projectSlug: string;
  targetModel: CommentTargetModel;
  targetId: string;
}) {
  const membership = useMembership();
  if (!membership) return null;
  return (
    <WorkspaceSection title="Comments" icon={MessageSquare}>
      <CommentPanel
        projectSlug={projectSlug}
        kind={membership.world.kind}
        targetModel={targetModel}
        targetId={targetId}
        place="workspace"
      />
    </WorkspaceSection>
  );
}
