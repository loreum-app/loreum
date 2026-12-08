/** The text a screen reader announces: decorative, aria-hidden parts left out. */
export function readableText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll("[aria-hidden='true']").forEach((part) => {
    part.remove();
  });
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}
