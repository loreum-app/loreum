import Link from "next/link";
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type UrlTransform,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import type {
  ReferenceResolution,
  ReferenceResolutions,
  ReferenceTarget,
} from "@loreum/types";
import {
  IMAGE_SOURCE_PREFIX,
  imageUrlFor,
} from "@/components/references/image-source";
import {
  brokenReason,
  referenceText,
} from "@/components/references/reference-markdown";
import { imageSrc } from "@/lib/images";
import { cn } from "@/lib/utils";
import { MAX_API_PATH_LENGTH, wikiGet, worldPath } from "@/lib/wiki-api";
import {
  REF_HREF,
  remarkReferences,
  tokenize,
} from "@/components/references/reference-tokens";
import {
  headingSlug,
  remarkArticleHeadings,
  type ArticleHeadingOptions,
} from "@/lib/article-outline";
import { EntityLink } from "./entity-link";
import "./wiki-prose.css";

/** URL-safe id for a heading, stable across renders. */
export function headingId(text: string, prefix?: string) {
  const base = headingSlug(text);
  return prefix ? `${prefix}-${base}` : base;
}

function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf(
      (node as { props: { children?: React.ReactNode } }).props.children,
    );
  }
  return "";
}

// react-markdown drops URLs with unknown schemes; uploaded images use "image:".
const urlTransform: UrlTransform = (url, key, node) =>
  key === "src" && node.tagName === "img" && url.startsWith(IMAGE_SOURCE_PREFIX)
    ? url
    : defaultUrlTransform(url);

/** Where a resolved reference leads on the public wiki. */
export function wikiHrefForTarget(
  worldSlug: string,
  target: ReferenceTarget,
): string {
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

/** The most targets the API resolves in one request. */
const MAX_TARGETS_PER_LOOKUP = 200;

/**
 * What the world's written [[...]] targets refer to, cached like the page.
 * The targets are sent in as many requests as needed to keep each within
 * the API's limits on targets and path length. A target too long to send
 * on its own, longer than any name, stays unresolved.
 */
async function resolveTargets(
  worldSlug: string,
  targets: string[],
): Promise<ReferenceResolutions> {
  const prefix = `/worlds/${worldSlug}/references/resolve?`;
  const batches: string[][] = [];
  let batch: string[] = [];
  let length = prefix.length;
  for (const target of new Set(targets)) {
    const param = `target=${encodeURIComponent(target)}`;
    if (prefix.length + param.length > MAX_API_PATH_LENGTH) continue;
    if (
      batch.length === MAX_TARGETS_PER_LOOKUP ||
      (batch.length > 0 && length + 1 + param.length > MAX_API_PATH_LENGTH)
    ) {
      batches.push(batch);
      batch = [];
      length = prefix.length;
    }
    length += (batch.length > 0 ? 1 : 0) + param.length;
    batch.push(param);
  }
  if (batch.length > 0) batches.push(batch);
  const answers = await Promise.all(
    batches.map((params) =>
      wikiGet<ReferenceResolutions>(`${prefix}${params.join("&")}`),
    ),
  );
  return Object.assign({}, ...answers.map((answer) => answer ?? {}));
}

/**
 * Renders a body field (description, backstory, notes, lore content, or
 * published manuscript) for the public wiki. [[...]] references link to the
 * entry they name, with a preview card for entities; a reference that names
 * nothing, or more than one entry, reads as its words. Headings inside the
 * body sit one level below the article's section headings and get ids for
 * "On this page".
 */
export async function RichText({
  children,
  worldSlug,
  idPrefix,
  outline,
  className,
}: {
  children: string;
  worldSlug: string;
  /** Namespaces heading ids when several bodies share a page. */
  idPrefix?: string;
  /**
   * Renders the text as a whole article (a lore article): headings keep
   * their level as sections (h2) and subsections (h3) with the ids
   * extractArticleOutline gives.
   */
  outline?: ArticleHeadingOptions;
  className?: string;
}) {
  const { text, refs, raw } = tokenize(children);
  const resolutions = await resolveTargets(
    worldSlug,
    refs.map((ref) => ref.target),
  );

  const reference = (href: string, content: React.ReactNode) => {
    const ref = refs[Number(href.slice(REF_HREF.length))];
    if (!ref) return <>{content}</>;
    const resolution: ReferenceResolution | undefined = resolutions[ref.target];
    const label = referenceText(ref, resolution);
    if (resolution?.status === "resolved") {
      const { target } = resolution;
      return target.model === "Entity" && target.slug ? (
        <EntityLink slug={target.slug}>{label}</EntityLink>
      ) : (
        <Link href={wikiHrefForTarget(worldSlug, target)}>{label}</Link>
      );
    }
    return (
      <span
        title={resolution ? brokenReason(ref.target, resolution) : undefined}
      >
        {label}
      </span>
    );
  };

  const link: Components["a"] = ({ href, children: content }) =>
    href?.startsWith(REF_HREF) ? (
      reference(href, content)
    ) : (
      <ExternalAwareLink href={href}>{content}</ExternalAwareLink>
    );

  // Uploaded images, written ![caption](image:<id>), load from the API; the
  // wiki only shows public worlds, whose images need no session.
  const img: Components["img"] = ({ src, alt, title }) => {
    const url = typeof src === "string" ? imageUrlFor(src, imageSrc) : null;
    if (!url) return null;
    const caption = alt?.trim() ?? "";
    return (
      <span className="markdown-figure">
        {/* eslint-disable-next-line @next/next/no-img-element -- images from any source, sized by CSS */}
        <img src={url} alt={caption} title={title ?? undefined} />
        {caption && (
          <span className="markdown-figure-caption" aria-hidden="true">
            {caption}
          </span>
        )}
      </span>
    );
  };

  if (outline) {
    return (
      <div className={cn("wiki-prose wiki-article", className)}>
        <ReactMarkdown
          remarkPlugins={[
            remarkGfm,
            remarkReferences(raw),
            remarkArticleHeadings(outline),
          ]}
          components={{ a: link, img }}
          urlTransform={urlTransform}
        >
          {text}
        </ReactMarkdown>
      </div>
    );
  }

  const heading =
    (Tag: "h3" | "h4") =>
    ({ children: content }: { children?: React.ReactNode }) => (
      <Tag id={Tag === "h3" ? headingId(textOf(content), idPrefix) : undefined}>
        {content}
      </Tag>
    );

  return (
    <div className={cn("wiki-prose", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkReferences(raw)]}
        components={{
          img,
          h1: heading("h3"),
          h2: heading("h3"),
          h3: heading("h4"),
          h4: heading("h4"),
          a: link,
        }}
        urlTransform={urlTransform}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** A link that opens other sites in a new tab. */
function ExternalAwareLink({
  href,
  children,
}: {
  href?: string;
  children?: React.ReactNode;
}) {
  const external = href ? /^https?:\/\//.test(href) : false;
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {children}
    </a>
  );
}
