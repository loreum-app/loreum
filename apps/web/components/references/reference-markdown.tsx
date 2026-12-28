import Link from "next/link";
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type UrlTransform,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  referenceKey,
  segments,
  splitTarget,
  type ParsedReference,
} from "@loreum/references";
import type {
  ReferenceResolution,
  ReferenceResolutions,
  ReferenceTarget,
} from "@loreum/types";
import { IMAGE_SOURCE_PREFIX, imageUrlFor } from "./image-source";
import {
  REF_HREF,
  SECTION_PROPERTY,
  remarkReferences,
  remarkSections,
  tokenizeSections,
} from "./reference-tokens";
import {
  remarkArticleHeadings,
  type ArticleHeadingOptions,
} from "@/lib/article-outline";
import "../markdown.css";

/*
 * Markdown with [[...]] references rendered as links (see reference-tokens).
 *
 * Pure: no fetching. The app and the public wiki pass in resolutions and a
 * way to build hrefs, so this renders on the server and the client alike.
 */

/** The words a reference shows: its label, else the written name without a type prefix. */
export function referenceText(
  reference: Pick<ParsedReference, "target" | "label">,
  resolution: ReferenceResolution | undefined,
): string {
  if (reference.label) return reference.label;
  if (resolution?.status === "resolved") {
    const { name } = splitTarget(reference.target);
    if (referenceKey(name) === referenceKey(resolution.target.name))
      return name;
  }
  return reference.target;
}

/** Why a reference does not link, for its tooltip. */
export function brokenReason(
  target: string,
  resolution: ReferenceResolution,
): string {
  if (resolution.status === "ambiguous") {
    const options = resolution.candidates
      .map((c) => `${c.name} (${(c.itemTypeName ?? c.kind).toLowerCase()})`)
      .join(", ");
    return `"${target}" matches more than one record: ${options}. Add a type prefix, such as [[Location:${splitTarget(target).name}]].`;
  }
  const similar =
    resolution.status === "unresolved" ? resolution.suggestions : [];
  if (similar?.length) {
    const names = similar.map((s) => s.name).join(", ");
    return `Nothing in this world is named "${target}" yet. Did you mean: ${names}?`;
  }
  return `Nothing in this world is named "${target}" yet.`;
}

export interface ReferenceMarkdownProps {
  children: string;
  /** Resolutions by written target. While undefined, references show as plain text. */
  resolutions?: ReferenceResolutions;
  hrefFor: (target: ReferenceTarget) => string;
  /** The URL for an uploaded image, written as ![caption](image:<id>). */
  resolveImageSrc?: (imageId: string) => string;
  /** Loads each image only when it is scrolled to, for a page with many. */
  lazyImages?: boolean;
  /**
   * Renders the text as an article: headings get stable ids, levels are
   * normalized to h2 to h4, and a leading heading repeating the title is
   * dropped. extractArticleOutline gives the same headings for a contents list.
   */
  outline?: ArticleHeadingOptions;
  /**
   * Renders a short value inside a line of text, such as an infobox value:
   * a span with inline formatting and references, no paragraphs or blocks.
   */
  inline?: boolean;
  /**
   * For an author, the secret sections the text has markers for, and how to
   * show one around its rendered text. Without them markers show nothing.
   */
  sections?: {
    list: readonly { id: string; body: string }[];
    render: (id: string, content: React.ReactNode) => React.ReactNode;
  };
  className?: string;
}

/** What an inline value may contain; anything else keeps only its text. */
const INLINE_ELEMENTS = ["p", "a", "strong", "em", "code", "del", "br"];

// react-markdown drops URLs with unknown schemes; uploaded images use "image:".
const urlTransform: UrlTransform = (url, key, node) =>
  key === "src" && node.tagName === "img" && url.startsWith(IMAGE_SOURCE_PREFIX)
    ? url
    : defaultUrlTransform(url);

export function ReferenceMarkdown({
  children,
  resolutions,
  hrefFor,
  resolveImageSrc,
  lazyImages,
  outline,
  inline = false,
  sections,
  className,
}: ReferenceMarkdownProps) {
  const { text, refs, raw, bodies } = tokenizeSections(
    children,
    sections?.list,
  );
  const sectionStep = remarkSections(sections ? bodies : null);

  const components: Components = {
    img({ src, alt, title }) {
      const url =
        typeof src === "string" ? imageUrlFor(src, resolveImageSrc) : null;
      const caption = alt?.trim() ?? "";
      if (!url) {
        return (
          <span className="markdown-image-missing">
            {caption || "Image not available"}
          </span>
        );
      }
      // Markdown puts images inside paragraphs, so the figure is built from
      // spans. The caption shows the alt text, which screen readers already
      // announce from the image.
      return (
        <span className="markdown-figure">
          {/* eslint-disable-next-line @next/next/no-img-element -- images from any source, sized by CSS */}
          <img
            loading={lazyImages ? "lazy" : undefined}
            src={url}
            alt={caption}
            title={title ?? undefined}
          />
          {caption && (
            <span className="markdown-figure-caption" aria-hidden="true">
              {caption}
            </span>
          )}
        </span>
      );
    },
    section({ node, children: content, ...attributes }) {
      const id = node?.properties[SECTION_PROPERTY];
      // Footnotes are a section too.
      if (typeof id !== "string" || !sections) {
        return <section {...attributes}>{content}</section>;
      }
      return <>{sections.render(id, content)}</>;
    },
    // Only real attributes reach the DOM; react-markdown also passes `node`.
    a({ href, title, children: content }) {
      if (!href?.startsWith(REF_HREF)) {
        return (
          <a href={href} title={title}>
            {content}
          </a>
        );
      }
      const reference = refs[Number(href.slice(REF_HREF.length))];
      if (!reference) return <>{content}</>;
      const resolution = resolutions?.[reference.target];
      const label = referenceText(reference, resolution);

      if (!resolution) return <span>{label}</span>;
      if (resolution.status === "resolved") {
        return (
          <Link href={hrefFor(resolution.target)} className="reference-link">
            {label}
          </Link>
        );
      }
      return (
        <span
          className="reference-broken"
          title={brokenReason(reference.target, resolution)}
          data-status={resolution.status}
        >
          {label}
        </span>
      );
    },
  };

  if (inline) {
    return (
      <span className={className}>
        <ReactMarkdown
          remarkPlugins={[remarkGfm, sectionStep, remarkReferences(raw)]}
          components={{ ...components, p: ({ children: line }) => <>{line}</> }}
          allowedElements={INLINE_ELEMENTS}
          unwrapDisallowed
          urlTransform={urlTransform}
        >
          {text}
        </ReactMarkdown>
      </span>
    );
  }

  return (
    <div className={`markdown-content ${className ?? ""}`}>
      <ReactMarkdown
        remarkPlugins={[
          remarkGfm,
          sectionStep,
          remarkReferences(raw),
          ...(outline ? [remarkArticleHeadings(outline)] : []),
        ]}
        components={components}
        urlTransform={urlTransform}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** Every written target in a text, for fetching resolutions. */
export function targetsIn(text: string | null | undefined): string[] {
  if (!text) return [];
  return segments(text).flatMap((s) =>
    s.kind === "reference" ? [s.reference.target] : [],
  );
}
