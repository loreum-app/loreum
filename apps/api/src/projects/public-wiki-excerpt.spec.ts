import { describe, expect, it } from "vitest";
import { excerpt } from "./public-wiki.service";

/** Milliseconds fn takes to run once. */
function timed(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

describe("excerpt", () => {
  it("shows a link's text and drops images, code blocks, and heading marks", () => {
    const markdown = [
      "# The Saltmere Accord",
      "",
      "![Map of the coast](https://example.com/map.png)",
      "",
      "Signed at [Saltmere](/worlds/echo/locations/saltmere) by **three** houses.",
      "",
      "```",
      "ledger entry 41",
      "```",
      "> It held for _forty_ years.",
    ].join("\n");

    expect(excerpt(markdown)).toBe(
      "The Saltmere Accord Signed at Saltmere by three houses. It held for forty years.",
    );
  });

  it("keeps a link title and a destination with a space-separated title", () => {
    expect(excerpt('See [the treaty](/lore/treaty "Treaty text") here.')).toBe(
      "See the treaty here.",
    );
  });

  it("shows a link's text when its URL holds parentheses", () => {
    expect(
      excerpt(
        "Born on [Tatooine](https://starwars.fandom.com/wiki/Tatooine_(planet)) in the Outer Rim.",
      ),
    ).toBe("Born on Tatooine in the Outer Rim.");
  });

  it("drops an image whose path holds parentheses", () => {
    expect(excerpt("![Map](/img/map_(v2).png) The coast road.")).toBe(
      "The coast road.",
    );
  });

  it("previews the prose after a long code block", () => {
    expect(
      excerpt(`\`\`\`\n${"x".repeat(10_000)}\n\`\`\`\n\nThe tide rose.`),
    ).toBe("The tide rose.");
  });

  it("leaves out a code block that is never closed", () => {
    expect(
      excerpt(`The tide rose.\n\n\`\`\`\n${"x".repeat(10_000)}\n\`\`\``),
    ).toBe("The tide rose.");
  });

  it("cuts long prose at the limit with an ellipsis", () => {
    expect(excerpt("word ".repeat(10), 12)).toBe("word word w…");
  });

  it("returns null for a body with no prose", () => {
    expect(excerpt("```\ncode only\n```")).toBeNull();
    expect(excerpt(null)).toBeNull();
  });

  it("previews prose that follows several kilobytes of images", () => {
    const image = `![x](https://example.com/${"a".repeat(200)}.png)\n`;
    expect(excerpt(`${image.repeat(20)}The story starts here.`)).toBe(
      "The story starts here.",
    );
  });

  // A public wiki request runs this on every lore body, so an anonymous
  // reader must not be able to stall the server with a crafted article.
  it.each([
    ["opening brackets", "[".repeat(100_000)],
    ["image openings", "![".repeat(50_000)],
    ["link text without a destination", "[a](".repeat(50_000)],
    ["code fences", "```a".repeat(50_000)],
    ["code fences and one left open", "```a".repeat(50_001)],
    ["nested parentheses in a destination", `[a](${"(".repeat(100_000)}`],
    ["links with unbalanced destinations", "[a](b(c(".repeat(30_000)],
  ])("finishes quickly on a body of many %s", (_label, body) => {
    expect(timed(() => excerpt(body))).toBeLessThan(200);
  });
});
