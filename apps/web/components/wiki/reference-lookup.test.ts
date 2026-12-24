import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferenceLookup } from "./reference-lookup";

// Rendered for a visitor's request, with Next's data cache passed through.
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  unstable_cache: (read: () => Promise<unknown>) => read,
}));

/** Answers each target as unresolved, and records what each request asked. */
function recordLookups() {
  const lookups: string[][] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const targets = new URL(url).searchParams.getAll("target");
      lookups.push(targets);
      return Response.json(
        Object.fromEntries(targets.map((t) => [t, { status: "unresolved" }])),
      );
    }),
  );
  return lookups;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ReferenceLookup", () => {
  it("looks up the targets of a page's 300 texts in one request, asking for each once", async () => {
    const lookups = recordLookups();
    const lookup = new ReferenceLookup("star-wars");

    const answers = await Promise.all(
      Array.from({ length: 300 }, (_, i) =>
        lookup.resolve(["Han Solo", `Planet ${i % 3}`]),
      ),
    );

    expect(lookups).toEqual([["Han Solo", "Planet 0", "Planet 1", "Planet 2"]]);
    expect(answers[1]).toMatchObject({
      "Han Solo": { status: "unresolved" },
      "Planet 1": { status: "unresolved" },
    });
  });

  it("asks only for new targets when a text renders later", async () => {
    const lookups = recordLookups();
    const lookup = new ReferenceLookup("star-wars");
    await lookup.resolve(["Han Solo"]);

    const later = await lookup.resolve(["Han Solo", "Chewbacca"]);

    expect(lookups).toEqual([["Han Solo"], ["Chewbacca"]]);
    expect(later).toEqual({
      "Han Solo": { status: "unresolved" },
      Chewbacca: { status: "unresolved" },
    });
  });

  it("makes no request for a text without references", async () => {
    const lookups = recordLookups();

    expect(await new ReferenceLookup("star-wars").resolve([])).toEqual({});

    expect(lookups).toEqual([]);
  });

  it("fails every text that shares a refused request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 429 })),
    );
    const lookup = new ReferenceLookup("star-wars");

    const results = await Promise.allSettled([
      lookup.resolve(["Han Solo"]),
      lookup.resolve(["Chewbacca"]),
    ]);

    expect(results.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);
  });
});
