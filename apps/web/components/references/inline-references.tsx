"use client";

import { Fragment, useMemo } from "react";
import Link from "next/link";
import { segments } from "@loreum/references";
import { appHrefForTarget, useReferenceResolutions } from "@/lib/references";
import { referenceText } from "./reference-markdown";

/**
 * Plain text with [[...]] references linked, for short fields shown inline
 * (descriptions, notes) where markdown block layout would be wrong.
 */
export function InlineReferences({
  projectSlug,
  text,
}: {
  projectSlug: string;
  text: string;
}) {
  const parts = useMemo(() => segments(text), [text]);
  const targets = useMemo(
    () =>
      parts.flatMap((p) =>
        p.kind === "reference" ? [p.reference.target] : [],
      ),
    [parts],
  );
  const resolutions = useReferenceResolutions(projectSlug, targets);

  return (
    <>
      {parts.map((part, i) => {
        if (part.kind === "text")
          return <Fragment key={i}>{part.text}</Fragment>;
        const { reference } = part;
        const resolution = resolutions?.[reference.target];
        const label = referenceText(reference, resolution);
        if (resolution?.status === "resolved") {
          return (
            <Link
              key={i}
              href={appHrefForTarget(projectSlug, resolution.target)}
              className="font-medium text-foreground underline decoration-primary/60 underline-offset-[3px] hover:decoration-primary"
            >
              {label}
            </Link>
          );
        }
        if (resolution) {
          return (
            <span
              key={i}
              className="cursor-help underline decoration-destructive/70 decoration-dashed underline-offset-[3px]"
              title={
                resolution.status === "ambiguous"
                  ? `"${reference.target}" matches more than one record. Add a type prefix, such as [[Location:${reference.target}]].`
                  : `Nothing in this world is named "${reference.target}" yet.`
              }
            >
              {label}
            </span>
          );
        }
        return <Fragment key={i}>{label}</Fragment>;
      })}
    </>
  );
}
