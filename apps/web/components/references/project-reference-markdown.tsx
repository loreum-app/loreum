"use client";

import { useMemo } from "react";
import { appHrefForTarget, useReferenceResolutions } from "@/lib/references";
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
  return (
    <ReferenceMarkdown
      resolutions={resolutions}
      hrefFor={(target) => appHrefForTarget(projectSlug, target)}
      className={className}
    >
      {children}
    </ReferenceMarkdown>
  );
}
