import { characterGenerator } from "./character-generator";
import { creatureGenerator } from "./creature-generator";
import { itemGenerator } from "./item-generator";
import { nameGenerator } from "./name-generator";
import { organizationGenerator } from "./organization-generator";
import { placeGenerator } from "./place-generator";
import { questGenerator } from "./quest-generator";
import type { Generator } from "./types";

/**
 * The word lists by version. An address holds seeds, which are positions in
 * these lists, so a shared result stays the same only while the lists it was
 * made from do. Lists that have been released are never changed: to add or
 * change words, copy the generators into a new version, make it the current
 * one, and keep the old ones here for the addresses that name them. The one
 * exception is a name added to refused-names.ts, which stops showing
 * everywhere. index.test.ts fails when a released list changes.
 */
const LISTS: Readonly<Record<string, readonly Generator[]>> = {
  "1": [
    nameGenerator,
    characterGenerator,
    placeGenerator,
    organizationGenerator,
    itemGenerator,
    creatureGenerator,
    questGenerator,
  ],
};
export const CURRENT_VERSION = "1";

/** The generators as the pages list them. */
export const GENERATORS: readonly Generator[] = LISTS[CURRENT_VERSION]!;

/** A version that has lists, which an address may name; or the current one. */
export function versionFrom(value: unknown): string {
  return typeof value === "string" && Object.hasOwn(LISTS, value)
    ? value
    : CURRENT_VERSION;
}

export function generatorAt(
  slug: string,
  version: string = CURRENT_VERSION,
): Generator | undefined {
  return LISTS[version]?.find((generator) => generator.slug === slug);
}
