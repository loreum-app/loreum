/**
 * The text a screen reader announces: decorative, aria-hidden parts left out.
 * It reads the text nodes in place rather than cloning the element, since
 * jsdom clones slowly enough that reading 150 cards took close to half a
 * second.
 */
export function readableText(element: Element): string {
  const parts: string[] = [];
  const read = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent ?? "");
      return;
    }
    if (
      node !== element &&
      node instanceof Element &&
      node.getAttribute("aria-hidden") === "true"
    ) {
      return;
    }
    node.childNodes.forEach(read);
  };
  read(element);
  return parts.join("").replace(/\s+/g, " ").trim();
}
