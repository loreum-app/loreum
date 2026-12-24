"use client";

import { useMemo } from "react";
import { appHrefForTarget, useReferenceResolutions } from "@/lib/references";
import type { SecretSection } from "@loreum/types";
import { SecretSectionFrame } from "@/components/rich-text/secret-section";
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
  sections,
  className,
}: {
  projectSlug: string;
  children: string;
  /** The record's secret sections, which only an author receives. */
  sections?: readonly SecretSection[];
  outline?: ReferenceMarkdownProps["outline"];
  inline?: boolean;
  className?: string;
}) {
  const targets = useMemo(
    () => [children, ...(sections ?? []).map((s) => s.body)].flatMap(targetsIn),
    [children, sections],
  );
  const resolutions = useReferenceResolutions(projectSlug, targets);
  const { resolveImageSrc } = useRichTextImages();
  return (
    <ReferenceMarkdown
      resolutions={resolutions}
      hrefFor={(target) => appHrefForTarget(projectSlug, target)}
      resolveImageSrc={resolveImageSrc}
      outline={outline}
      inline={inline}
      sections={
        sections && {
          list: sections,
          render: (id, content) => (
            <SecretSectionFrame
              projectSlug={projectSlug}
              sectionId={id}
              section={sections.find((s) => s.id === id) ?? null}
            >
              {content}
            </SecretSectionFrame>
          ),
        }
      }
      className={className}
    >
      {children}
    </ReferenceMarkdown>
  );
}
