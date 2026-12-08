import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vec3 } from "./layout";
import {
  forgetGalaxyLayouts,
  parseCachedLayout,
  readCachedLayoutText,
  writeCachedLayout,
} from "./layout-cache";

const layout = {
  signature: "2.1.abc",
  positions: new Map<string, Vec3>([
    ["luke", [1, 2, 3]],
    ["leia", [4, 5, 6]],
  ]),
};
const DRAFT_KEY = "loreum:section-draft:entity-1/secrets";

function storedKeys(): string[] {
  return Object.keys({ ...window.localStorage }).sort();
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("galaxy layout cache", () => {
  it("stores the workspace and the wiki layouts of a world separately", () => {
    writeCachedLayout(
      { audience: "workspace", worldSlug: "star-wars" },
      layout,
      1,
    );
    writeCachedLayout(
      { audience: "wiki", worldSlug: "star-wars" },
      { ...layout, signature: "1.0.def" },
      2,
    );
    expect(storedKeys()).toEqual([
      "loreum:galaxy-layout:v1:wiki:star-wars",
      "loreum:galaxy-layout:v1:ws:star-wars",
    ]);
    expect(
      JSON.parse(
        readCachedLayoutText({
          audience: "workspace",
          worldSlug: "star-wars",
        })!,
      ),
    ).toEqual({
      signature: "2.1.abc",
      positions: [
        ["luke", [1, 2, 3]],
        ["leia", [4, 5, 6]],
      ],
      at: 1,
    });
  });

  it("reads back the layout it wrote", () => {
    const key = { audience: "workspace", worldSlug: "star-wars" } as const;
    writeCachedLayout(key, layout, 1);
    expect(parseCachedLayout(readCachedLayoutText(key))).toEqual(layout);
  });

  it("treats an entry with a malformed position as missing", () => {
    expect(
      parseCachedLayout(
        JSON.stringify({ signature: "s", positions: [["luke", [1, "2", 3]]] }),
      ),
    ).toBeNull();
  });

  it("keeps only the eight most recently written worlds", () => {
    for (let at = 1; at <= 9; at++) {
      writeCachedLayout(
        { audience: "workspace", worldSlug: `world-${at}` },
        layout,
        at,
      );
    }
    expect(storedKeys()).toEqual([
      "loreum:galaxy-layout:v1:ws:world-2",
      "loreum:galaxy-layout:v1:ws:world-3",
      "loreum:galaxy-layout:v1:ws:world-4",
      "loreum:galaxy-layout:v1:ws:world-5",
      "loreum:galaxy-layout:v1:ws:world-6",
      "loreum:galaxy-layout:v1:ws:world-7",
      "loreum:galaxy-layout:v1:ws:world-8",
      "loreum:galaxy-layout:v1:ws:world-9",
    ]);
  });

  it("frees the other layouts and retries once when storage is full, leaving drafts alone", () => {
    window.localStorage.setItem(DRAFT_KEY, "{}");
    writeCachedLayout({ audience: "workspace", worldSlug: "old" }, layout, 1);
    writeCachedLayout({ audience: "wiki", worldSlug: "older" }, layout, 2);
    const realSetItem = Storage.prototype.setItem;
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      })
      .mockImplementation(function (this: Storage, key, value) {
        realSetItem.call(this, key, value);
      });

    writeCachedLayout({ audience: "workspace", worldSlug: "new" }, layout, 3);

    expect(setItem).toHaveBeenCalledTimes(2);
    expect(storedKeys()).toEqual(["loreum:galaxy-layout:v1:ws:new", DRAFT_KEY]);
  });

  it("still stores the layout when storage is full and refuses to remove the other layouts", () => {
    writeCachedLayout({ audience: "workspace", worldSlug: "old" }, layout, 1);
    const realSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      })
      .mockImplementation(function (this: Storage, key, value) {
        realSetItem.call(this, key, value);
      });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("The operation is insecure", "SecurityError");
    });
    const key = { audience: "workspace", worldSlug: "new" } as const;

    expect(() => writeCachedLayout(key, layout, 2)).not.toThrow();

    expect(parseCachedLayout(readCachedLayoutText(key))).toEqual(layout);
    expect(storedKeys()).toEqual([
      "loreum:galaxy-layout:v1:ws:new",
      "loreum:galaxy-layout:v1:ws:old",
    ]);
  });

  it("gives up quietly when storage is still full after freeing space", () => {
    window.localStorage.setItem(DRAFT_KEY, "{}");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(() =>
      writeCachedLayout({ audience: "workspace", worldSlug: "new" }, layout, 1),
    ).not.toThrow();
    expect(storedKeys()).toEqual([DRAFT_KEY]);
  });

  it("forgets every layout and nothing else", () => {
    window.localStorage.setItem(DRAFT_KEY, "{}");
    window.localStorage.setItem("loreum-theme", "dark");
    writeCachedLayout({ audience: "workspace", worldSlug: "a" }, layout, 1);
    writeCachedLayout({ audience: "wiki", worldSlug: "b" }, layout, 2);
    window.localStorage.setItem("loreum:galaxy-layout:v0:ws:a", "{}");

    forgetGalaxyLayouts();

    expect(storedKeys()).toEqual([DRAFT_KEY, "loreum-theme"].sort());
  });
});
