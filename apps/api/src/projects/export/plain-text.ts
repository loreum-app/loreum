import {
  segments,
  splitTarget,
  type ParsedReference,
} from "@loreum/references";
import type { ProjectPrefixes } from "../../references/reference-index";
import { composeSections } from "../../sections/section-text";

/** The words a `[[link]]` shows. */
export function linkWords(
  { target, label }: ParsedReference,
  prefixes: ProjectPrefixes,
): string {
  if (label) return label;
  const { prefix, name } = splitTarget(target);
  return prefix && prefixes.match(prefix) ? name : target;
}

/** The text with each `[[link]]` replaced by the words it shows. */
export function plainLinks(
  text: string | null | undefined,
  prefixes: ProjectPrefixes,
): string {
  if (!text) return "";
  return segments(text)
    .map((segment) =>
      segment.kind === "text"
        ? segment.text
        : linkWords(segment.reference, prefixes),
    )
    .join("");
}

/**
 * A record's text as an export shows it: secret sections in place, or left
 * out with their markers, and links as plain words.
 */
export function exportedText(
  text: string | null | undefined,
  sections: readonly { id: string; body: string }[],
  secrets: boolean,
  prefixes: ProjectPrefixes,
): string {
  if (!text) return "";
  const composed = composeSections(text, (id) =>
    secrets ? sections.find((section) => section.id === id)?.body : null,
  );
  return plainLinks(composed, prefixes);
}
