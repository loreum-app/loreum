"use client";

import { createContext, useContext, useMemo } from "react";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { X } from "lucide-react";
import { useReferenceResolutions } from "@/lib/references";
import { brokenReason, referenceText } from "../references/reference-markdown";
import { imageUrlFor } from "../references/image-source";
import type { ReferenceAttributes } from "./schema";

/** What node views need from the editor that renders them. */
export interface EditorViewContext {
  projectSlug: string;
  resolveImageSrc?: (imageId: string) => string;
  /** Opens the link dialog for the selected reference. */
  editReference: () => void;
}

export const EditorViewContext = createContext<EditorViewContext>({
  projectSlug: "",
  editReference: () => {},
});

/**
 * A reference shown the way the page shows it: its label or the record's
 * name, linked style when it resolves and marked when it does not.
 */
export function ReferenceChip({ node, selected }: ReactNodeViewProps) {
  const { projectSlug, editReference } = useContext(EditorViewContext);
  const { target, label } = node.attrs as ReferenceAttributes;
  const targets = useMemo(() => [target], [target]);
  const resolution = useReferenceResolutions(projectSlug, targets)?.[target];
  const text = referenceText({ target, label }, resolution);

  let title = `Link to "${target}". Double-click or press Ctrl+K to change it.`;
  if (resolution && resolution.status !== "resolved") {
    title = brokenReason(target, resolution);
  }

  return (
    <NodeViewWrapper
      as="span"
      className="reference-chip"
      data-status={resolution?.status ?? "pending"}
      data-selected={selected ? "" : undefined}
      data-reference-target={target}
      title={title}
      onDoubleClick={editReference}
    >
      {text}
    </NodeViewWrapper>
  );
}

/** An inline image with an editable caption (its Markdown alt text). */
export function ImageView({
  node,
  selected,
  updateAttributes,
  deleteNode,
}: ReactNodeViewProps) {
  const { resolveImageSrc } = useContext(EditorViewContext);
  const src = node.attrs.src as string;
  const caption = (node.attrs.alt as string) ?? "";
  const url = imageUrlFor(src, resolveImageSrc);

  return (
    <NodeViewWrapper
      as="span"
      className="markdown-figure rich-text-figure"
      data-selected={selected ? "" : undefined}
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- images from any source, sized by CSS
        <img src={url} alt={caption} data-drag-handle="" />
      ) : (
        <span className="markdown-image-missing" data-drag-handle="">
          Image not available
        </span>
      )}
      <span className="rich-text-figure-controls">
        <input
          className="markdown-figure-caption rich-text-caption"
          aria-label="Image caption"
          placeholder="Add a caption"
          value={caption}
          onChange={(e) => updateAttributes({ alt: e.target.value })}
        />
        <button
          type="button"
          className="rich-text-figure-remove"
          aria-label="Remove image"
          title="Remove image"
          onClick={deleteNode}
        >
          <X className="size-3.5" />
        </button>
      </span>
    </NodeViewWrapper>
  );
}
