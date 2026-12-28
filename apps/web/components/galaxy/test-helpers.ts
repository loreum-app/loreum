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

/**
 * A stand-in for window.matchMedia on a screen of this size, which jsdom
 * lacks. It reads the width, height, orientation, and pointer conditions, and
 * no other condition matches.
 */
export function mediaFor({
  width,
  height,
  touch = false,
}: {
  width: number;
  height: number;
  touch?: boolean;
}) {
  const holds = (condition: string): boolean => {
    const [name, value = ""] = condition.split(":").map((part) => part.trim());
    switch (name) {
      case "max-width":
        return width <= parseFloat(value);
      case "max-height":
        return height <= parseFloat(value);
      case "orientation":
        return value === (width > height ? "landscape" : "portrait");
      case "pointer":
        return value === (touch ? "coarse" : "fine");
      default:
        return false;
    }
  };
  return (query: string) =>
    ({
      matches: [...query.matchAll(/\(([^)]*)\)/g)].every(([, condition]) =>
        holds(condition!),
      ),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
}
