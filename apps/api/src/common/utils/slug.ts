import { Prisma } from "../../../generated/prisma/client";

// Latin letters that Unicode does not decompose into a base letter plus an
// accent, so removing accents alone would leave them unchanged.
const LATIN_LETTERS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  þ: "th",
  ı: "i",
};

/** Matches any slug slugify can return. */
export const SLUG_PATTERN = /^[\p{L}\p{N}\p{M}]+(?:-[\p{L}\p{N}\p{M}]+)*$/u;

/** The slug of a name that has no letters or digits, such as "🐉" or "?!". */
const FALLBACK_SLUG = "untitled";

/**
 * Turns a name into a URL slug, keeping the letters and digits of every
 * script the way Wikipedia titles do:
 *
 * - Letters are lowercased where the script has case ("Фортуна" becomes
 *   "фортуна"; "일련번호" and "瓦亞克納" are unchanged).
 * - Accented Latin letters become their base letter ("Padmé" becomes
 *   "padme"), and ß, æ, œ, ø, đ, ð, ł, þ, and ı are spelled out. Combining
 *   marks on letters of other scripts are kept, because those scripts need
 *   them ("हिन्दी" stays "हिन्दी").
 * - Apostrophes and invisible formatting characters are removed, so
 *   "Padmé's" becomes "padmes".
 * - Every other character, including spaces, underscores, dashes, slashes,
 *   punctuation, and emoji, separates words, and each run of separators
 *   becomes one hyphen. Leading and trailing hyphens are removed.
 *
 * A name with no letters or digits gets `fallback`, so a slug is never empty.
 * Slugs can contain non-ASCII characters; callers that put one in a URL must
 * percent-encode it.
 */
export function slugify(input: string, fallback = FALLBACK_SLUG): string {
  const slug = input
    .normalize("NFKD")
    .toLowerCase()
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .replace(/[ßæœøđðłþı]/g, (letter) => LATIN_LETTERS[letter] ?? letter)
    .replace(/['‘’ʼʻ`´׳״\p{Cf}]/gu, "")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    // A mark with no letter before it (an emoji's variation selector, say)
    // would otherwise start a word.
    .replace(/(^|-)\p{M}+/gu, "$1")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .normalize("NFC");
  return slug || fallback;
}

/**
 * Generates a unique slug within a project scope.
 * Checks for collisions and appends a counter or random suffix. A slug in
 * `reserved` is never given.
 */
export async function generateUniqueSlug(
  prisma: Prisma.TransactionClient,
  table: string,
  name: string,
  projectId: string,
  existingId?: string,
  reserved: ReadonlySet<string> = new Set(),
): Promise<string> {
  const baseSlug = slugify(name);
  let slug = baseSlug;
  let counter = 0;

  while (true) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic table access
    const existing = await (prisma as any)[table].findFirst({
      where: {
        projectId,
        slug,
        ...(existingId ? { id: { not: existingId } } : {}),
      },
      select: { id: true },
    });

    if (!existing && !reserved.has(slug)) return slug;

    counter++;
    slug = `${baseSlug}-${counter}`;
  }
}

/**
 * Project slugs the web app uses for its own pages under /projects/, which a
 * world's workspace at /projects/<slug> would otherwise share: /projects/new
 * creates a world.
 */
export const RESERVED_PROJECT_SLUGS: ReadonlySet<string> = new Set(["new"]);

/**
 * Generates a slug no other project has: project slugs are unique across the
 * site, since they name the world in every URL. A reserved slug is never
 * given, so a world named "New" gets "new-1".
 */
export async function generateUniqueProjectSlug(
  prisma: Prisma.TransactionClient,
  name: string,
  existingId?: string,
): Promise<string> {
  const baseSlug = slugify(name);
  let slug = baseSlug;
  let counter = 0;

  while (true) {
    if (!RESERVED_PROJECT_SLUGS.has(slug)) {
      const existing = await prisma.project.findUnique({
        where: { slug },
        select: { id: true },
      });

      if (!existing || existing.id === existingId) return slug;
    }

    counter++;
    slug = `${baseSlug}-${counter}`;
  }
}

/**
 * Generates a unique username from a display name.
 */
export async function generateUniqueUsername(
  prisma: Prisma.TransactionClient,
  name: string,
): Promise<string> {
  const baseUsername = slugify(name, "user");
  let username = baseUsername;
  let counter = 0;

  while (true) {
    const existing = await prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });

    if (!existing) return username;

    counter++;
    if (counter > 5) {
      // After 5 attempts, add random suffix to avoid slow sequential search
      const random = Math.random().toString(36).substring(2, 6);
      username = `${baseUsername}-${random}`;
    } else {
      username = `${baseUsername}-${counter}`;
    }
  }
}
