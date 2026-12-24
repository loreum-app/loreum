"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReferenceResolutions, ReferenceTarget } from "@loreum/types";
import { api } from "@/lib/api";
import { imageSrc } from "@/lib/images";
import { worldPath } from "@/lib/wiki-paths";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import {
  ReferenceMarkdown,
  targetsIn,
} from "@/components/references/reference-markdown";

/** Where a comment or note is shown, which decides where its links lead. */
export type CommentPlace = "workspace" | "wiki";

/**
 * A comment's or note's Markdown. Its [[links]] resolve as the reader may
 * see them: in the workspace through the reader's own access, on the wiki by
 * the public wiki's rules. A link the reader can't follow reads as its words.
 */
export function CommentMarkdown({
  projectSlug,
  place,
  children,
}: {
  projectSlug: string;
  place: CommentPlace;
  children: string;
}) {
  if (place === "workspace") {
    return (
      <ProjectReferenceMarkdown projectSlug={projectSlug} className="text-sm">
        {children}
      </ProjectReferenceMarkdown>
    );
  }
  return (
    <WikiCommentMarkdown worldSlug={projectSlug}>
      {children}
    </WikiCommentMarkdown>
  );
}

function wikiHref(worldSlug: string, target: ReferenceTarget): string {
  switch (target.model) {
    case "Entity":
      return worldPath(worldSlug, `/entities/${target.slug}`);
    case "LoreArticle":
      return worldPath(worldSlug, `/lore/${target.slug}`);
    case "TimelineEvent":
      return worldPath(worldSlug, `/timeline#event-${target.id}`);
    case "Quest":
      // Quests have no wiki page, and the public resolver returns none.
      return worldPath(worldSlug);
  }
}

function WikiCommentMarkdown({
  worldSlug,
  children,
}: {
  worldSlug: string;
  children: string;
}) {
  const targets = useMemo(() => targetsIn(children), [children]);
  const [resolutions, setResolutions] = useState<ReferenceResolutions>();

  useEffect(() => {
    if (targets.length === 0) return;
    let current = true;
    const query = new URLSearchParams();
    for (const target of targets) query.append("target", target);
    api<ReferenceResolutions>(
      `/worlds/${worldSlug}/references/resolve?${query}`,
    ).then(
      (resolved) => current && setResolutions(resolved),
      // Links stay as their words when they can't be resolved.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [worldSlug, targets]);

  return (
    <ReferenceMarkdown
      resolutions={resolutions}
      hrefFor={(target) => wikiHref(worldSlug, target)}
      resolveImageSrc={imageSrc}
      className="text-sm"
    >
      {children}
    </ReferenceMarkdown>
  );
}
