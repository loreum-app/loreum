import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  parseReferences,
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
import "../markdown.css";

/*
 * Markdown with [[...]] references rendered as links. References are swapped
 * for private-use placeholder characters before markdown parses the text,
 * because markdown would otherwise turn an escaped "\[[" into a plain "[["
 * that then looked like a reference. A remark step turns placeholders back
 * into links. The parser skips code, so code never holds a placeholder.
 *
 * Pure: no fetching. The app and the public wiki pass in resolutions and a
 * way to build hrefs, so this renders on the server and the client alike.
 */

const OPEN = "";
const CLOSE = "";
const TOKEN = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
const REF_HREF = "#loreum-ref-";

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

function tokenize(text: string): {
  text: string;
  refs: ParsedReference[];
  raw: string[];
} {
  // Everything outside reference spans is passed through exactly as written:
  // markdown renders "\[[" as "[[" outside code and keeps code literal, and
  // the parser already ignores references inside code.
  const refs = parseReferences(text);
  const raw = refs.map((r) => text.slice(r.start, r.end));
  let out = "";
  let cursor = 0;
  refs.forEach((ref, i) => {
    out += text.slice(cursor, ref.start) + `${OPEN}${i}${CLOSE}`;
    cursor = ref.end;
  });
  return { text: out + text.slice(cursor), refs, raw };
}

function remarkReferences(raw: string[]) {
  const restore = (value: string) =>
    value.replace(TOKEN, (_, i: string) => raw[Number(i)] ?? "");

  const walk = (node: MdNode) => {
    if (node.type === "inlineCode" || node.type === "code") {
      if (node.value) node.value = restore(node.value);
      return;
    }
    if (!node.children) return;
    const next: MdNode[] = [];
    for (const child of node.children) {
      if (child.type !== "text" || !child.value?.includes(OPEN)) {
        walk(child);
        next.push(child);
        continue;
      }
      let last = 0;
      for (const match of child.value.matchAll(TOKEN)) {
        const at = match.index ?? 0;
        if (at > last)
          next.push({ type: "text", value: child.value.slice(last, at) });
        next.push({
          type: "link",
          url: `${REF_HREF}${match[1]}`,
          children: [{ type: "text", value: raw[Number(match[1])] ?? "" }],
        });
        last = at + match[0].length;
      }
      if (last < child.value.length) {
        next.push({ type: "text", value: child.value.slice(last) });
      }
    }
    node.children = next;
  };
  return () => (tree: MdNode) => walk(tree);
}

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

function brokenReason(target: string, resolution: ReferenceResolution): string {
  if (resolution.status === "ambiguous") {
    const options = resolution.candidates
      .map((c) => `${c.name} (${(c.itemTypeName ?? c.kind).toLowerCase()})`)
      .join(", ");
    return `"${target}" matches more than one record: ${options}. Add a type prefix, such as [[Location:${splitTarget(target).name}]].`;
  }
  return `Nothing in this world is named "${target}" yet.`;
}

export interface ReferenceMarkdownProps {
  children: string;
  /** Resolutions by written target. While undefined, references show as plain text. */
  resolutions?: ReferenceResolutions;
  hrefFor: (target: ReferenceTarget) => string;
  className?: string;
}

export function ReferenceMarkdown({
  children,
  resolutions,
  hrefFor,
  className,
}: ReferenceMarkdownProps) {
  const { text, refs, raw } = tokenize(children);

  const components: Components = {
    a({ href, children: content, ...props }) {
      if (!href?.startsWith(REF_HREF)) {
        return (
          <a href={href} {...props}>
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

  return (
    <div className={`markdown-content ${className ?? ""}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkReferences(raw)]}
        components={components}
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
