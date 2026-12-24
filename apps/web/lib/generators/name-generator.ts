import {
  firstName,
  fullName,
  namedWithEpithet,
  type NameLength,
  type NameSound,
} from "./names";
import type { Generator, GeneratorPart } from "./types";

const NAMES_SHOWN = 10;

const namePart = (index: number): GeneratorPart => ({
  key: `n${index + 1}`,
  label: `Name ${index + 1}`,
  write: ({ random, options }) => {
    const sound = options.sound as NameSound;
    const length = options.length as NameLength;
    switch (options.form) {
      case "first":
        return { text: firstName(sound, random, length) };
      case "epithet":
        return { text: namedWithEpithet(sound, random, length) };
      default:
        return { text: fullName(sound, random, length) };
    }
  },
});

export const nameGenerator: Generator = {
  slug: "names",
  title: "Name generator",
  noun: "list",
  lede: "Ten invented names at a time, in the sound you choose. Keep the ones you like and replace the rest.",
  metaTitle: "Fantasy and Sci-Fi Name Generator",
  metaDescription:
    "Free character name generator for RPGs, novels, and tabletop games. Choose a sound, replace names one at a time, and copy the list. No account needed.",
  options: [
    {
      key: "sound",
      label: "Sound",
      choices: [
        { value: "soft", label: "Soft and flowing" },
        { value: "hard", label: "Short and hard" },
        { value: "grand", label: "Old and grand" },
        { value: "homely", label: "Plain and rural" },
        { value: "far", label: "Far future" },
        { value: "worn", label: "After a collapse" },
      ],
    },
    {
      key: "form",
      label: "Form",
      choices: [
        { value: "full", label: "First and family name" },
        { value: "first", label: "First name only" },
        { value: "epithet", label: "Name with a title" },
      ],
    },
    {
      key: "length",
      label: "First name",
      choices: [
        { value: "short", label: "Shorter" },
        { value: "long", label: "Longer" },
      ],
    },
  ],
  parts: Array.from({ length: NAMES_SHOWN }, (_, index) => namePart(index)),
  nameList: true,
  targets: ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"],
  uses: [
    {
      title: "One sound for each culture",
      text: "Give every region or people in your world one sound. In a computer RPG, a player who hears a short, hard name will guess where that shopkeeper grew up.",
    },
    {
      title: "Different first letters",
      text: "In a novel, readers mix up characters whose names start alike. Replace a name until the main cast has different first letters and lengths.",
    },
    {
      title: "Names in reserve",
      text: "In a tabletop game, players talk to people you never planned. Copy a list before the session and cross names off as you use them.",
    },
  ],
};
