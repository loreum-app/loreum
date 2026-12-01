"use client";

import { useMemo } from "react";
import { appHrefForTarget, useReferenceResolutions } from "@/lib/references";
import { useRichTextImages } from "./image-context";
import { ReferenceMarkdown, targetsIn } from "./reference-markdown";

/** Markdown for the signed-in app, with [[...]] references linked to app pages. */
export function ProjectReferenceMarkdown({
  projectSlug,
  children,
  className,
}: {
  projectSlug: string;
  children: string;
  className?: string;
}) {
  const targets = useMemo(() => targetsIn(children), [children]);
  const resolutions = useReferenceResolutions(projectSlug, targets);
  const { resolveImageSrc } = useRichTextImages();
  return (
    <ReferenceMarkdown
      resolutions={resolutions}
      hrefFor={(target) => appHrefForTarget(projectSlug, target)}
      resolveImageSrc={resolveImageSrc}
      className={className}
    >
      {children}
    </ReferenceMarkdown>
  );
}
