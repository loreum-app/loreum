import { BadRequestException } from "@nestjs/common";

export const PRONOUNS_OFF_MESSAGE =
  'Pronouns are turned off for this world. Turn on "Use pronouns" in world settings first.';

/** Saved pronouns stay stored while a world doesn't use them; reads hide them. */
export function visiblePronouns(
  usePronouns: boolean,
  pronouns: string | null,
): string | null {
  return usePronouns ? pronouns : null;
}

/** Refuses a write that sends pronouns (even null) to a world that doesn't use them. */
export function assertPronounsAllowed(
  usePronouns: boolean,
  sent: unknown,
): void {
  if (!usePronouns && sent !== undefined) {
    throw new BadRequestException(PRONOUNS_OFF_MESSAGE);
  }
}
