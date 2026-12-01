"use client";

import { useMemo } from "react";
import { appHrefForTarget, useReferenceResolutions } from "@/lib/references";
import { useRichTextImages } from "./image-context";
import {
  ReferenceMarkdown,
  targetsIn,
  type ReferenceMarkdownProps,
} from "./reference-markdown";

/** Markdown for the signed-in app, with [[...]] references linked to app pages. */
export function ProjectReferenceMarkdown({
  projectSlug,
  children,
  outline,
  inline,
  className,
}: {
  projectSlug: string;
  children: string;
  outline?: ReferenceMarkdownProps["outline"];
  inline?: boolean;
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
      outline={outline}
      inline={inline}
      className={className}
    >
      {children}
    </ReferenceMarkdown>
  );
}
