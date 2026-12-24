import { compound, drawName } from "./names";
import type { Random } from "./random";
import {
  inventedName,
  SETTING_OPTION,
  settingOf,
  wordsFor,
  type Setting,
} from "./settings";
import { linePart } from "./templates";
import { capitalize, fill, sentence, titleCase } from "./text";
import type { Generator } from "./types";

type Kind = "settlement" | "wild" | "building" | "ruin" | "inn";

/** What a place is, by kind and setting; the noun goes in its name. */
const BASES: Record<Kind, Record<Setting, readonly [string, string][]>> = {
  settlement: {
    fantasy: [
      ["a fishing village on stilts", "Landing"],
      ["a market town inside an old fort", "Market"],
      ["a mining town that sleeps by day", "Delve"],
      ["a walled city with three rulers", "Gate"],
      ["a farming village around one huge tree", "Hollow"],
      ["a harbor town built from wrecked ships", "Harbor"],
      ["a mountain village reached by rope bridge", "Rise"],
      ["a river town that moves with the floods", "Ford"],
    ],
    space: [
      ["a mining settlement in a crater", "Crater"],
      ["a domed farm town", "Dome"],
      ["a trading station built from old ships", "Station"],
      ["a floating city above the clouds", "Heights"],
      ["a colony that has lost its records", "Colony"],
      ["an ice town over a buried sea", "Shelf"],
      ["a tower city with its own weather", "Spire"],
      ["a dockside district that never closes", "Docks"],
    ],
    ruins: [
      ["a walled camp in a parking structure", "Camp"],
      ["a farm commune behind a fence of cars", "Acres"],
      ["a village on a stopped train", "Junction"],
      ["a floating market of tied boats", "Rafts"],
      ["a town around a working pump", "Well"],
      ["a settlement under a highway bridge", "Bridge"],
      ["a rooftop village joined by planks", "Rooftops"],
      ["a trading post in an old fuel station", "Crossing"],
    ],
  },
  wild: {
    fantasy: [
      ["a forest where every path curves", "Wood"],
      ["a marsh that glows after rain", "Marsh"],
      ["a mountain pass full of old shrines", "Pass"],
      ["a lake with no reflection", "Lake"],
      ["a valley of standing stones", "Valley"],
      ["a moor where sound carries for miles", "Moor"],
      ["an island that is only there at low tide", "Isle"],
      ["a canyon of singing wind", "Canyon"],
    ],
    space: [
      ["a plain of black glass", "Plain"],
      ["a jungle that grows toward radio signals", "Tangle"],
      ["a canyon with its own small storms", "Rift"],
      ["a field of frozen geysers", "Field"],
      ["an ocean covered in drifting islands", "Drift"],
      ["a desert of fine metal dust", "Waste"],
      ["a cave system that breathes", "Deep"],
      ["a ridge where compasses spin", "Ridge"],
    ],
    ruins: [
      ["a forest growing through a suburb", "Grove"],
      ["a dry lake full of boats", "Basin"],
      ["a highway buried in sand", "Stretch"],
      ["a flooded valley with church roofs above the water", "Water"],
      ["a wild orchard nobody planted", "Orchard"],
      ["a hill of glass and brick", "Hill"],
      ["a burned plain where flowers came back", "Burn"],
      ["a swamp around an old power line", "Fen"],
    ],
  },
  building: {
    fantasy: [
      ["a library that lends out more than books", "Library"],
      ["a temple shared by two faiths", "Temple"],
      ["a tower with one door too many", "Tower"],
      ["a manor where the clocks disagree", "Manor"],
      ["a prison run by former prisoners", "Keep"],
      ["a bathhouse where deals are made", "Baths"],
      ["a workshop that never lets its fire go out", "Forge"],
      ["a hospital in a former stable", "Infirmary"],
    ],
    space: [
      ["a clinic that asks no questions", "Clinic"],
      ["a research lab with a sealed floor", "Laboratory"],
      ["an archive kept at freezing cold", "Archive"],
      ["a courthouse on a docked ship", "Court"],
      ["a repair yard full of half built machines", "Yard"],
      ["a power plant with one operator", "Works"],
      ["a school for pilots", "Academy"],
      ["a greenhouse the size of a town", "Gardens"],
    ],
    ruins: [
      ["a clinic in a former bank", "Clinic"],
      ["a school with a wall around it", "School"],
      ["a radio station that still broadcasts", "Station"],
      ["a workshop in an aircraft hangar", "Hangar"],
      ["a library kept in shipping crates", "Library"],
      ["a courthouse used as a granary", "Granary"],
      ["a theater where people sleep in the seats", "Theater"],
      ["a power plant guarded like a temple", "Works"],
    ],
  },
  ruin: {
    fantasy: [
      ["a sunken palace", "Palace"],
      ["a fortress broken in half", "Fortress"],
      ["a tomb with its door open", "Tomb"],
      ["an abandoned dwelling carved for giants", "Hall"],
      ["a ruined monastery on a cliff", "Monastery"],
      ["a dead wizard's workshop", "Workshop"],
      ["a city buried up to its rooftops", "Rooftops"],
      ["an aqueduct that leads nowhere", "Aqueduct"],
    ],
    space: [
      ["a wreck older than spaceflight", "Wreck"],
      ["an empty station with its lights on", "Station"],
      ["a failed colony", "Landing"],
      ["an alien vault with no visible door", "Vault"],
      ["a battlefield of dead machines", "Field"],
      ["a cracked dome open to the sky", "Dome"],
      ["a mine closed without explanation", "Shaft"],
      ["a telescope pointed at the ground", "Observatory"],
    ],
    ruins: [
      ["a sealed bunker", "Bunker"],
      ["a mall taken over by trees", "Arcade"],
      ["an airport where planes are still waiting", "Terminal"],
      ["a military base stripped to the walls", "Base"],
      ["a tower block leaning on its neighbor", "Tower"],
      ["a museum with one locked room", "Museum"],
      ["a subway line half under water", "Line"],
      ["an amusement park with one working light", "Park"],
    ],
  },
  inn: {
    fantasy: [
      ["a crossroads inn with a long memory", "Inn"],
      ["a tavern built into a bridge", "Tavern"],
      ["a potion shop with a strict returns policy", "Remedies"],
      ["a tea house for retired adventurers", "Tea House"],
      ["a pawnshop for enchanted goods", "Pawnshop"],
      ["a bakery that opens at midnight", "Bakery"],
    ],
    space: [
      ["a bar in a spinning cargo pod", "Bar"],
      ["a noodle counter with the best gossip on the station", "Counter"],
      ["a parts shop run by a former android", "Parts"],
      ["a hotel with rooms for any atmosphere", "Hotel"],
      ["a tea garden under a cracked skylight", "Tea Garden"],
      ["a casino where nobody uses money", "Casino"],
    ],
    ruins: [
      ["a bar inside a bus", "Bar"],
      ["a trading counter behind thick glass", "Exchange"],
      ["a kitchen that feeds anyone who works", "Kitchen"],
      ["a hostel in an old fire station", "Hostel"],
      ["a repair shop that takes stories as payment", "Repairs"],
      ["a tea stall at the edge of the safe road", "Stall"],
    ],
  },
};

const KINDS = Object.keys(BASES) as Kind[];

const FIRST_WORDS =
  "alder amber ash barley bramble bright cinder clear cold crow deep dry dusk ember fallow far fern frost gorse heron hollow lantern linden lone low mill moss nettle north otter quiet reed salt sedge slate slow stone thorn tide wind winter".split(
    " ",
  );
const SECOND_WORDS =
  "bank barrow bend brook cross fen field ford gate hollow landing light mere moor mouth point reach rest ridge shade shelf side spring stead vale wade walk water well".split(
    " ",
  );
const SIGN_THINGS =
  "anchor badger bell boot candle comet crow drum fiddle goose hare heron kettle key ladder lamp lantern moth needle otter pear pilot plow raven saddle spoon stag teapot thimble umbrella wheel".split(
    " ",
  );
const SIGN_QUALITIES =
  "blue borrowed brass cheerful crooked drowsy gilded honest hungry last late laughing leaning lucky merry patient quiet restless rusty second sleeping spare spotted thirsty tipsy unlikely wandering".split(
    " ",
  );

function placeName(
  noun: string,
  kind: string,
  setting: Setting,
  random: Random,
): string {
  if (kind === "inn") {
    return drawName(() => {
      const sign = titleCase(
        `the ${random.pick(SIGN_QUALITIES)} ${random.pick(SIGN_THINGS)}`,
      );
      return random.next() < 0.6 ? sign : `${sign} ${noun}`;
    });
  }
  return drawName(() => {
    const invented = inventedName(setting, random);
    const plain = compound(FIRST_WORDS, SECOND_WORDS, random);
    return random.pick([
      plain,
      `${plain} ${noun}`,
      `${invented} ${noun}`,
      `${capitalize(random.pick(FIRST_WORDS))} ${noun}`,
      `${noun} of ${invented}`,
    ]);
  });
}

export const placeGenerator: Generator = {
  slug: "places",
  title: "Place generator",
  noun: "place",
  lede: "Towns, wilds, buildings, ruins, and inns, each with someone in charge and something wrong.",
  metaTitle: "Town, Tavern, and Location Generator",
  metaDescription:
    "Free location generator for computer RPGs, novels, and tabletop games: towns, taverns, wilderness, and ruins with trouble and a secret. No account needed.",
  options: [
    SETTING_OPTION,
    {
      key: "kind",
      label: "Kind of place",
      choices: [
        { value: "any", label: "Any" },
        { value: "settlement", label: "Town or settlement" },
        { value: "wild", label: "Wilderness" },
        { value: "building", label: "Building" },
        { value: "ruin", label: "Ruin" },
        { value: "inn", label: "Inn or shop" },
      ],
    },
  ],
  parts: [
    {
      key: "name",
      label: "Name",
      follows: "what",
      write: ({ random, options, followed }) => ({
        text: placeName(
          followed.noun!,
          followed.kind!,
          settingOf(options),
          random,
        ),
      }),
    },
    {
      key: "what",
      label: "What it is",
      write: ({ random, options }) => {
        const setting = settingOf(options);
        const kind = KINDS.find((one) => one === options.kind);
        const chosen = kind ?? random.pick(KINDS);
        const [text, noun] = random.pick(BASES[chosen][setting]);
        const ending = random.pick([
          "",
          ", a day's travel from {site}",
          ", older than {authority}",
          ", rebuilt after {event}",
          ", known for its {goods}",
          ", left off most maps",
          ", quieter than it was before {event}",
          ", where {goods} costs twice what it should",
          ", built with its back to {site}",
          ", watched from a distance by {authority}",
          ", smaller than visitors expect",
          ", and proud of never having closed",
          ", half of it newer than {event}",
          ", with one road in and no road out",
          ", named after somebody nobody remembers",
          ", still waiting for {authority} to send help",
          ", once the pride of {authority}",
          ", on the way to {site} and nowhere else",
          ", where strangers are fed first and questioned after",
          ", held together by habit and good carpentry",
        ]);
        return {
          text: sentence(
            fill(text + ending, wordsFor(setting, random), random),
          ),
          facts: { noun, kind: chosen },
        };
      },
    },
    linePart(
      { key: "senses", label: "First impression" },
      [
        "{smell}, and {sound}",
        "{sound}, long before anything comes into view",
        "{light}, and {smell}",
        "{light}, and {sound}",
      ],
      {
        smell: [
          "a smell of rain on hot stone",
          "a smell of woodsmoke and oranges",
          "a smell of old paper",
          "a smell of machine oil",
          "a smell of fresh bread with no bakery in sight",
          "a smell of salt and rust",
          "a smell of crushed mint",
          "a smell of wet dogs and soup",
          "a sharp smell of vinegar",
          "a sweetness in the air that nobody mentions",
        ],
        sound: [
          "bells that don't quite agree",
          "a hum that comes up through the ground",
          "hammering that stops when strangers arrive",
          "somebody practicing the same tune",
          "water running under the floor",
          "flags snapping in the wind",
          "laughter from a room with no door",
          "birds that answer footsteps",
          "a silence that feels arranged",
          "chains moving slowly",
        ],
        light: [
          "light that comes from below",
          "long shadows at every hour",
          "windows painted shut",
          "strings of small lamps",
          "one bright color on every door",
          "dust that glitters",
          "smoke lying low along the ground",
          "chalk marks on every corner",
        ],
      },
    ),
    linePart({ key: "landmark", label: "Landmark" }, [
      "a statue with its face removed after {event}",
      "a great pile of {goods} that nobody may touch",
      "a clock that runs backward",
      "a well that echoes a moment late",
      "a wall where people write the names of the missing",
      "a staircase that ends in the air",
      "a gate with no wall on either side",
      "a bell that {authority} has forbidden anyone to ring",
      "a machine nobody remembers building",
      "a table set for a guest who never came",
      "a mural of {event} with one figure painted over",
      "a stone that stays warm all winter",
      "the grave of {name}, always with fresh flowers",
      "a tower that leans toward {site}",
      "a monument to {thing}",
      "a door from {site}, brought here piece by piece",
      "a row of empty chairs facing {site}",
      "a tree with a coin pressed into it for every birth",
      "a sign that has been corrected by three different hands",
      "a fountain that runs only on the anniversary of {event}",
      "a long wall painted with the wrong map",
      "a lamp that {name} has kept lit since {event}",
      "a boat, a long way from any water",
      "a scale used to settle arguments about {goods}",
      "a bridge that was finished from one side only",
      "a chimney that smokes though nobody lives below it",
    ]),
    linePart({ key: "people", label: "Who is here" }, [
      "{person} who runs everything without holding any office",
      "{name}, sent by {authority} and ignored by everyone",
      "{crew}, pretending to be merchants",
      "families who came after {event} and never unpacked",
      "{person} and {person}, who have not spoken in years",
      "{name}, who charges {goods} for directions",
      "a single caretaker who says there are twelve",
      "workers waiting for {authority} to pay them",
      "{person} who greets every visitor by the wrong name",
      "travelers stuck here since {event}",
      "{crew}, who keep the peace better than {authority} did",
      "{name}, who claims to own the place and has papers for it",
      "two families who share one kitchen and no opinions",
      "{person}, on the way to somewhere better for ten years now",
      "old friends of {name}, who all tell the story differently",
      "a night crew that the day crew has never met",
      "{name}, hiding from {crew} under a borrowed name",
      "people who sell {goods} and people who miss it",
      "{person} and a very large dog",
      "an inspector from {authority} who has started to like it here",
      "the last three people who remember {event}",
      "{name}, who fixes what breaks and breaks what bores them",
      "guests who arrived for one night and stayed",
      "{crew}, on their best behavior",
    ]),
    linePart({ key: "trouble", label: "Trouble" }, [
      "{danger}, and nobody agrees whose job that is",
      "the {goods} ran out, and {authority} is not coming",
      "{crew} arrived last week and will not say when they leave",
      "{thing} has gone missing, and everyone suspects {person}",
      "people who go to {site} come back changed",
      "{authority} wants the place emptied within a month",
      "{danger}, a little closer every night",
      "two groups both hold papers that prove they own it",
      "somebody has been stealing {goods} a little at a time",
      "{person} confessed to a crime that has not happened yet",
      "{authority} and {crew} have both asked for the same favor",
      "the road to {site} is closed, and the food came that way",
      "{name} left without a word, and so did the keys",
      "a letter from {authority} arrived, and nobody will read it aloud",
      "{crew} pays better than honest work, and people have noticed",
      "the well tastes different since {event}",
      "{person} has started a rumor that turns out to be true",
      "the lamps go out at the same minute every night",
      "everyone has been paid in {goods} that nobody wants",
      "{name} has come back, and only some people are pleased",
      "half the people here want to leave, and the other half need them",
      "something under the floor has started knocking",
      "{thing} is for sale, and it isn't the seller's to sell",
      "an old agreement with {crew} ends this week",
    ]),
    linePart({ key: "secret", label: "Secret", secret: true }, [
      "{thing} is hidden here, in plain sight",
      "it was built to keep something in",
      "{authority} knows about {danger} and has said nothing",
      "a tunnel leads to {site}",
      "everyone here agreed on the same lie about {event}",
      "{name} is buried under the main floor",
      "the whole place belongs to {crew}",
      "it was moved here from {site} in a single night",
      "one of the walls is newer than it should be",
      "{person} was left here to watch for a signal",
      "the {goods} sold here come from {site}",
      "there was a second place just like it, until {event}",
      "{name} never left, and lives behind a false wall",
      "the landmark was put up to hide a grave",
      "the person in charge takes orders from {crew}",
      "{authority} plans to let it fail",
      "nobody who lives here is using their own name",
      "{thing} was made here, and so was a second one",
      "the books have been false since {event}",
      "one of the regulars reports to {authority}",
      "there is enough {goods} under the floor to buy the whole road",
      "the way to {site} was closed from this side",
      "it is the only place {crew} is afraid of",
      "what happened during {event} was planned at a table here",
    ]),
  ],
  targets: ["LOCATION"],
  uses: [
    {
      title: "Computer RPGs",
      text: "The landmark gives players something to steer by, and the trouble is the first quest a visitor hears about.",
    },
    {
      title: "Novels",
      text: "Open the scene with the first impression, and let a character walk past the landmark before anyone explains it.",
    },
    {
      title: "Tabletop games",
      text: "When the party leaves the road you prepared, one result is enough for an evening: a place, a person, and a problem.",
    },
  ],
};
