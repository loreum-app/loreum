import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import {
  REF_HREF,
  remarkReferences,
  tokenize,
} from "@/components/references/reference-tokens";
import {
  referenceWords,
  remarkArticleHeadings,
  type ArticleHeadingOptions,
} from "@/lib/article-outline";
import "./wiki-prose.css";

/** URL-safe id for a heading, stable across renders. */
export function headingId(text: string, prefix?: string) {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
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

/**
 * Renders a body field (description, backstory, notes, lore content) for the
 * public wiki. Every body text goes through here so inline references between
 * entries can be resolved in one place. Headings inside the body sit one level
 * below the article's section headings and get ids for "On this page".
 */
export function RichText({
  children,
  idPrefix,
  outline,
  className,
}: {
  children: string;
  /** Namespaces heading ids when several bodies share a page. */
  idPrefix?: string;
  /**
   * Renders the text as a whole article (a lore article): headings keep
   * their level as sections (h2) and subsections (h3) with the ids
   * extractArticleOutline gives, and references read as their words.
   */
  outline?: ArticleHeadingOptions;
  className?: string;
}) {
  if (outline) {
    const { text, raw } = tokenize(children);
    return (
      <div className={cn("wiki-prose wiki-article", className)}>
        <ReactMarkdown
          remarkPlugins={[
            remarkGfm,
            remarkReferences(raw),
            remarkArticleHeadings(outline),
          ]}
          components={{
            a: ({ href, children: content }) =>
              href?.startsWith(REF_HREF) ? (
                <span>{referenceWords(textOf(content))}</span>
              ) : (
                <ExternalAwareLink href={href}>{content}</ExternalAwareLink>
              ),
          }}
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

  const components: Components = {
    h1: heading("h3"),
    h2: heading("h3"),
    h3: heading("h4"),
    h4: heading("h4"),
    a: ({ href, children: content }) => (
      <ExternalAwareLink href={href}>{content}</ExternalAwareLink>
    ),
  };

  return (
    <div className={cn("wiki-prose", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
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
