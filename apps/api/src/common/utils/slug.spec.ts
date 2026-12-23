/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma mocks require loose typing */
import { describe, it, expect, vi } from "vitest";
import {
  generateUniqueProjectSlug,
  generateUniqueSlug,
  generateUniqueUsername,
  slugify,
} from "./slug";

describe("slugify", () => {
  it.each([
    ["Darth Vader", "darth-vader"],
    ["  Hello World  ", "hello-world"],
    ["foo bar_baz", "foo-bar-baz"],
    ["Darth Vader!@#$%", "darth-vader"],
    ["a---b---c", "a-b-c"],
    ["--hello--", "hello"],
    ["R2-D2", "r2-d2"],
  ])("makes the Latin name %j into %j", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it.each([
    ["Padmé Amidala", "padme-amidala"],
    ["Ahch-Tö Señor Çelik", "ahch-to-senor-celik"],
    ["Tiếng Việt", "tieng-viet"],
    ["İstanbul", "istanbul"],
    ["Ærøskøbing Straße Łódź", "aeroskobing-strasse-lodz"],
  ])("gives the accented Latin name %j plain letters: %j", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it.each([
    ["Фортуна", "фортуна"],
    ["Брикет Компани", "брикет-компани"],
    ["Ελλάδα", "ελλάδα"],
    ["일련번호", "일련번호"],
    ["瓦亞克納", "瓦亞克納"],
    ["ドイツ帝国", "ドイツ帝国"],
    ["ルーク・スカイウォーカー", "ルーク-スカイウォーカー"],
    ["العالم الأعظم", "العالم-الأعظم"],
    ["استاد جونز", "استاد-جونز"],
    ["שלום עולם", "שלום-עולם"],
    ["हिन्दी", "हिन्दी"],
    ["ภาษาไทย", "ภาษาไทย"],
  ])("keeps the native script of %j: %j", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("keeps the words of every script in a mixed-script name", () => {
    expect(slugify("Rey 東京")).toBe("rey-東京");
  });

  it("returns composed characters, so a slug matches the name typed later", () => {
    const slug = slugify("ドイツ 일련번호");
    expect(slug).toBe(slug.normalize("NFC"));
  });

  it.each([
    ["Quests 1–3", "quests-1-3"],
    ["Then—Now", "then-now"],
    ["Light/Dark", "light-dark"],
    ["Dr.Who", "dr-who"],
    ["中文（简体）", "中文-简体"],
  ])("treats dashes and punctuation in %j as word breaks: %j", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("removes apostrophes inside a word", () => {
    expect(slugify("Padmé's Naboo")).toBe("padmes-naboo");
  });

  it("drops emoji next to words", () => {
    expect(slugify("❤️ Love")).toBe("love");
  });

  it.each(["", "   ", "🐉", "?!", "— —"])(
    "returns the fallback slug for %j, which has no letters or digits",
    (name) => {
      expect(slugify(name)).toBe("untitled");
    },
  );

  it("uses the caller's fallback when one is given", () => {
    expect(slugify("🐉", "user")).toBe("user");
  });
});

describe("generateUniqueSlug", () => {
  function mockPrisma(existingSlugs: string[]) {
    return {
      entity: {
        findFirst: vi.fn(({ where }: any) => {
          const found = existingSlugs.includes(where.slug);
          return Promise.resolve(found ? { id: "existing-id" } : null);
        }),
      },
    } as any;
  }

  it("returns base slug when no collision", async () => {
    const prisma = mockPrisma([]);
    const slug = await generateUniqueSlug(
      prisma,
      "entity",
      "My Entity",
      "proj-1",
    );
    expect(slug).toBe("my-entity");
  });

  it("appends counter on collision", async () => {
    const prisma = mockPrisma(["my-entity"]);
    const slug = await generateUniqueSlug(
      prisma,
      "entity",
      "My Entity",
      "proj-1",
    );
    expect(slug).toBe("my-entity-1");
  });

  it("increments counter for multiple collisions", async () => {
    const prisma = mockPrisma(["my-entity", "my-entity-1", "my-entity-2"]);
    const slug = await generateUniqueSlug(
      prisma,
      "entity",
      "My Entity",
      "proj-1",
    );
    expect(slug).toBe("my-entity-3");
  });

  it("scopes to projectId", async () => {
    const prisma = mockPrisma([]);
    await generateUniqueSlug(prisma, "entity", "Test", "proj-1");
    expect(prisma.entity.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ projectId: "proj-1" }),
      }),
    );
  });

  it("excludes own id on update", async () => {
    const prisma = mockPrisma(["my-entity"]);
    // Simulate: entity "my-entity" exists, but it's the one being updated
    prisma.entity.findFirst = vi.fn(({ where }: any) => {
      if (where.id?.not === "self-id" && where.slug === "my-entity") {
        return Promise.resolve(null); // excluded self
      }
      return Promise.resolve(null);
    });
    const slug = await generateUniqueSlug(
      prisma,
      "entity",
      "My Entity",
      "proj-1",
      "self-id",
    );
    expect(slug).toBe("my-entity");
  });
});

describe("generateUniqueProjectSlug", () => {
  function mockPrisma(existingSlugs: string[]) {
    return {
      project: {
        findUnique: vi.fn(({ where }: any) =>
          Promise.resolve(
            existingSlugs.includes(where.slug) ? { id: "existing-id" } : null,
          ),
        ),
      },
    } as any;
  }

  it("gives a world named New a slug that doesn't take the new-world page's address", async () => {
    expect(await generateUniqueProjectSlug(mockPrisma([]), "New")).toBe(
      "new-1",
    );
  });

  it("keeps counting past a taken slug after the reserved one", async () => {
    expect(await generateUniqueProjectSlug(mockPrisma(["new-1"]), "New")).toBe(
      "new-2",
    );
  });

  it("gives other names starting with new their own slug", async () => {
    expect(
      await generateUniqueProjectSlug(mockPrisma([]), "New Horizons"),
    ).toBe("new-horizons");
  });
});

describe("generateUniqueUsername", () => {
  function mockPrisma(existingUsernames: string[]) {
    return {
      user: {
        findUnique: vi.fn(({ where }: any) => {
          const found = existingUsernames.includes(where.username);
          return Promise.resolve(found ? { id: "existing-id" } : null);
        }),
      },
    } as any;
  }

  it("returns base username when no collision", async () => {
    const prisma = mockPrisma([]);
    const username = await generateUniqueUsername(prisma, "John Doe");
    expect(username).toBe("john-doe");
  });

  it("appends counter on collision", async () => {
    const prisma = mockPrisma(["john-doe"]);
    const username = await generateUniqueUsername(prisma, "John Doe");
    expect(username).toBe("john-doe-1");
  });

  it("defaults to 'user' for empty name", async () => {
    const prisma = mockPrisma([]);
    const username = await generateUniqueUsername(prisma, "");
    expect(username).toBe("user");
  });

  it("defaults to 'user' for a name with no letters or digits", async () => {
    const prisma = mockPrisma([]);
    const username = await generateUniqueUsername(prisma, "🐉");
    expect(username).toBe("user");
  });

  it("keeps a name's native script", async () => {
    const prisma = mockPrisma([]);
    const username = await generateUniqueUsername(prisma, "Иван Петров");
    expect(username).toBe("иван-петров");
  });
});
