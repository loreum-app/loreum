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

interface ScreenSize {
  width: number;
  height: number;
  touch?: boolean;
}

/**
 * Stands in for window.matchMedia, which jsdom lacks, on a screen of this
 * size. It reads the width, height, orientation, and pointer conditions, and
 * no other condition matches. Call the returned function to turn or resize
 * the screen: each query whose answer changes then tells its listeners, as a
 * browser does.
 */
export function installScreen(size: ScreenSize): (next: ScreenSize) => void {
  let screen = size;
  const holds = (condition: string): boolean => {
    const { width, height, touch = false } = screen;
    const [name, value = ""] = condition.split(":").map((part) => part.trim());
    switch (name) {
      case "min-width":
        return width >= parseFloat(value);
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
  const matches = (query: string) =>
    [...query.matchAll(/\(([^)]*)\)/g)].every(([, condition]) =>
      holds(condition!),
    );
  const listeners = new Set<{ query: string; notify: () => void }>();
  window.matchMedia = (query: string) =>
    ({
      get matches() {
        return matches(query);
      },
      media: query,
      addEventListener: (_type: string, notify: () => void) => {
        listeners.add({ query, notify });
      },
      removeEventListener: (_type: string, notify: () => void) => {
        for (const listener of listeners) {
          if (listener.query === query && listener.notify === notify) {
            listeners.delete(listener);
          }
        }
      },
    }) as unknown as MediaQueryList;
  return (next) => {
    const before = [...listeners].map((listener) => ({
      ...listener,
      matched: matches(listener.query),
    }));
    screen = next;
    for (const { query, notify, matched } of before) {
      if (matches(query) !== matched) notify();
    }
  };
}
