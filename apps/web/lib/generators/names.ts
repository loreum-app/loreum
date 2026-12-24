import type { Random } from "./random";
import { capitalize } from "./text";

/*
 * Invented names, built from syllables written for Loreum. Each sound is a
 * set of beginnings, middles, and endings, and is described by how it sounds,
 * never by a real language or people.
 */

export type NameSound = "soft" | "hard" | "grand" | "homely" | "far" | "worn";
export type NameLength = "short" | "long";

interface Syllables {
  start: readonly string[];
  middle: readonly string[];
  end: readonly string[];
}

const words = (list: string) => list.split(" ");

const FIRST: Record<Exclude<NameSound, "worn">, Syllables> = {
  soft: {
    start: words(
      "Ae Ali Bre Cae Ela Eli Fae Fio Ila Ise Lia Lou Mae Mire Nae Nole Oli Ore Phe Rhi Sae Sele Sio Tali Una Vae Wyle Ysa",
    ),
    middle: words("la le lo mi na ne ni ra re ri sa se tha ve vi wa"),
    end: words(
      "el en eth ia iel ine ira is ith lin lis lyn na nor ra rel sa sen vin ys",
    ),
  },
  hard: {
    start: words(
      "Brak Brun Dag Dorn Drem Gald Garr Gord Grum Gurn Harg Holg Karr Kell Kor Krag Marg Orn Rag Rold Rusk Skar Stov Tarn Thrag Torv Ulf Varg Vorn Wulf",
    ),
    middle: words("a e i o u"),
    end: words(
      "ak an ar dar den dra ek en eth gan in kar mar na nik rik rin ta un ur va vek",
    ),
  },
  grand: {
    start: words(
      "Alda Amber Ansa Belis Calde Corva Damer Evand Galta Haler Isola Joran Kasta Marce Oct Peren Quill Rosal Serap Tiber Ulver Valer Xanth Zephar",
    ),
    middle: words("a an ar be di el en er in is le li me or ri si ta ti va vi"),
    end: words(
      "ane anne ard elle enna ent era ese eus ian ias ine ion ista ivar ius ora orn ose umar une",
    ),
  },
  homely: {
    start: words(
      "Ab Bar Bet Bin Cob Dab Del Fen Gar Gil Hob Jem Jos Kib Lam Lin Lot Mab Mar Nan Ned Nib Oll Pell Pim Rud Sim Tam Tib Wat Wen Yar",
    ),
    middle: words("a e i o"),
    end: words(
      "bin den der ey ick in kin ley mer ny o on rel ric sy ter ton ver wick wyn y",
    ),
  },
  far: {
    start: words(
      "Ax Bex Cal Cy Dax Den Eno Io Jax Jun Kae Kir Lex Mav Nex Nov Or Pax Quin Rix Tam Tev Um Ves Vio Wex Xan Yor Zel Zin",
    ),
    middle: words("a ari e el i in o ori u"),
    end: words(
      "a an ara as el en eo i ia il in ion is ix o on or os un us ya yn",
    ),
  },
};

const NICKNAMES = words(
  "Ash Bolt Brick Cinder Cord Dust Ember Flint Gauge Gravel Hatch Hinge Ivy Jolt Kettle Knot Latch Magpie Mesh Moth Needle Patch Pebble Pike Plum Rust Salt Scrap Shale Spindle Splint Tack Thimble Tin Twine Wick Wire",
);

/** Family names are two plain words, or for some sounds a name of their own. */
const FAMILY_WORDS: Record<"homely" | "worn", [string[], string[]]> = {
  homely: [
    words(
      "Apple Barley Bramble Briar Brook Candle Clay Copper Cotter Fern Field Flint Gorse Hay Hearth Hedge Kettle Lamb Marsh Mill Moss Nettle Oat Pebble Quarry Reed Rush Sedge Sheaf Stone Thatch Thorn Till Water Wheat Wood",
    ),
    words(
      "bank bridge brook croft dale field ford gate ham hurst land ley mere path row side stead stone ton wade walk ward well wick worth",
    ),
  ],
  worn: [
    words(
      "Ash Bridge Cinder Copper Ditch Dust Fence Grain Gravel Rail Rain Road Rust Salt Signal Slate Smoke Tower Wire",
    ),
    words(
      "brook crane field gate hand lane line post ridge shaw ton walker ward water way well wright yard",
    ),
  ],
};

const FAR_FAMILY: [string[], string[]] = [
  words(
    "Ander Ardo Bell Calder Castor Corr Dray Ekko Ferro Halden Ister Jarr Kade Kess Lund Marr Navar Oster Pell Quade Rask Sarro Stell Talle Tarsi Voss Wexler Yarro Zann",
  ),
  ["a", "an", "en", "er", "ine", "is", "o", "os", "way", "well", "wick"],
];

const EPITHETS = [
  "the Patient",
  "the Quiet",
  "the Unasked",
  "the Lantern Bearer",
  "the Twice Crowned",
  "the Unpaid",
  "the Last to Leave",
  "the Barefoot",
  "the Salt Handed",
  "the Long Awaited",
  "the Ninth",
  "the Even Handed",
  "the Keeper of Keys",
  "the Well Fed",
  "the Unlucky",
  "the Ever Counting",
  "the Door Opener",
  "the Kind",
  "the Careful",
  "the Returned",
  "the Uncrowned",
  "the Slow to Anger",
  "the Truthful",
  "the Half Believed",
  "the Winter Guest",
  "the Unsigned",
  "the Good Neighbor",
  "the Sleepless",
  "the Generous",
  "the Often Mistaken",
  "the Bridge Builder",
  "the Unmoved",
  "the Early",
  "the Borrower",
  "the Peacemaker",
  "the Well Traveled",
];

/**
 * Fragments no generated name may hold, since syllables can join into an
 * insult or a crude word. It is broad on purpose: a refused name only costs
 * another draw.
 */
const UNSAFE =
  /nig|fag|fuc|fuk|cunt|cock|dick|dik|shit|shat|piss|puss|tit|twat|slut|whor|rape|rapi|anal|anus|arse|ass|cum|jiz|kike|spic|chin[ck]|coon|gook|wop|pak|tard|homo|dyke|porn|sex|nazi|hit[lt]|poo|bum|pube|peni|vag|seme|nonc|slag|slav|wank|boob|turd|negr|gyp|kill|dead|die$/i;

/** Brands and well known names the syllables could spell. */
const TAKEN = new Set(
  words(
    "Aeris Aerith Alia Calor Kain Lexus Liara Nexus Oreo Orin Tiberius Wheatley Xanthine",
  ),
);

/** Joins that are hard to say: "Liia", "Iaeor", "Tiberereus". */
const CLUMSY = /aa|ii|uu|yy|iy|yi|uo|[aeiou]{4}|(.)\1\1|(..)\2/i;

export function isSafeName(name: string): boolean {
  return name.split(" ").every((word) => !UNSAFE.test(word));
}

function readsWell(name: string): boolean {
  return isSafeName(name) && !CLUMSY.test(name) && !TAKEN.has(name);
}

/** Draws until a name reads well. */
function safe(draw: () => string): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const name = draw();
    if (readsWell(name)) return name;
  }
  throw new Error("The syllables give no safe name");
}

const endsInVowel = (text: string) => /[aeiouy]$/i.test(text);
const startsWithVowel = (text: string) => /^[aeiouy]/i.test(text);

/** Joins syllables, dropping a vowel where two would meet. */
function join(...syllables: string[]): string {
  return syllables.reduce((name, next) =>
    endsInVowel(name) && startsWithVowel(next) && name.length > 2
      ? name.slice(0, -1) + next
      : name + next,
  );
}

export function firstName(
  sound: NameSound,
  random: Random,
  length: NameLength = "short",
): string {
  if (sound === "worn") {
    return random.next() < 0.5
      ? random.pick(NICKNAMES)
      : firstName("homely", random, length);
  }
  const { start, middle, end } = FIRST[sound];
  return safe(() =>
    length === "long"
      ? join(random.pick(start), random.pick(middle), random.pick(end))
      : join(random.pick(start), random.pick(end)),
  );
}

export function familyName(sound: NameSound, random: Random): string {
  if (sound === "homely" || sound === "worn") {
    const [first, second] = FAMILY_WORDS[sound];
    return safe(() => compound(first, second, random));
  }
  if (sound === "far") {
    const [start, end] = FAR_FAMILY;
    return safe(() => join(random.pick(start), random.pick(end)));
  }
  return firstName(sound, random, "long");
}

/** Two plain words as one, "Millbrook", with no letter doubled at the join. */
export function compound(
  first: readonly string[],
  second: readonly string[],
  random: Random,
): string {
  const start = random.pick(first);
  const ends = second.filter(
    (word) => word !== start.toLowerCase() && word[0] !== start.at(-1),
  );
  return capitalize(start) + random.pick(ends);
}

export function fullName(
  sound: NameSound,
  random: Random,
  length: NameLength = "short",
): string {
  return `${firstName(sound, random, length)} ${familyName(sound, random)}`;
}

export function namedWithEpithet(
  sound: NameSound,
  random: Random,
  length: NameLength,
): string {
  return `${firstName(sound, random, length)} ${random.pick(EPITHETS)}`;
}
