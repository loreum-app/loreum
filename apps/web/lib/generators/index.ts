import { characterGenerator } from "./character-generator";
import { creatureGenerator } from "./creature-generator";
import { itemGenerator } from "./item-generator";
import { nameGenerator } from "./name-generator";
import { organizationGenerator } from "./organization-generator";
import { placeGenerator } from "./place-generator";
import { questGenerator } from "./quest-generator";
import type { Generator } from "./types";

export const GENERATORS: readonly Generator[] = [
  nameGenerator,
  characterGenerator,
  placeGenerator,
  organizationGenerator,
  itemGenerator,
  creatureGenerator,
  questGenerator,
];

export function generatorAt(slug: string): Generator | undefined {
  return GENERATORS.find((generator) => generator.slug === slug);
}
