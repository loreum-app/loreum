import { BadRequestException, ConflictException } from "@nestjs/common";

export interface OrderNouns {
  /** e.g. "scene" */
  one: string;
  /** e.g. "scenes" */
  many: string;
  /** What holds them, e.g. "chapter" */
  parent: string;
  /** Where moved-in items may come from, e.g. "work"; defaults to parent. */
  scope?: string;
}

/**
 * Checks a client's complete new order before anything is written:
 *
 * - every id appears once (400),
 * - every id is one the parent may hold (`allowed`; 400 for anything else,
 *   including ids from other projects, which are never distinguished),
 * - every item the parent holds now (`current`) is listed (409: the client's
 *   list is stale, e.g. someone added a scene since it loaded).
 */
export function assertCompleteOrder(
  ids: readonly string[],
  allowed: ReadonlySet<string>,
  current: ReadonlySet<string>,
  nouns: OrderNouns,
): void {
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException(
      `The new order lists a ${nouns.one} more than once.`,
    );
  }
  if (ids.some((id) => !allowed.has(id))) {
    throw new BadRequestException(
      `The new order includes ${nouns.many} that aren't in this ${nouns.scope ?? nouns.parent}. Reload and try again.`,
    );
  }
  const listed = new Set(ids);
  if ([...current].some((id) => !listed.has(id))) {
    throw new ConflictException(
      `This ${nouns.parent}'s ${nouns.many} changed since you loaded them. Reload and try again.`,
    );
  }
}
