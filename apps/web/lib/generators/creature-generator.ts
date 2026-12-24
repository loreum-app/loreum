import { isSafeName } from "./names";
import { SETTING_OPTION } from "./settings";
import { linePart, linesOf } from "./templates";
import { capitalize, sentence } from "./text";
import type { Generator } from "./types";

/** Words for a creature's name that fit where it is found. */
const HABITAT_WORDS: Record<string, readonly string[]> = {
  forest: "bark bramble briar fern leaf moss root thorn timber willow".split(
    " ",
  ),
  water: "brine current drift eddy foam kelp mire reed silt tide".split(" "),
  heights: "cliff cloud crag frost gale peak scree sleet summit wind".split(
    " ",
  ),
  dry: "ash bone cinder dune dust ember glass heat salt sand".split(" "),
  under: "blind cave chasm crystal deep gloom hollow lode stone vault".split(
    " ",
  ),
  town: "alley attic chimney drain gutter lamp market rafter soot wall".split(
    " ",
  ),
};

/** A body, and the word its name is built on. */
const BODIES: readonly [string, readonly string[]][] = [
  ["a long, low hunter on six legs", ["runner", "stalker", "crawler"]],
  ["a heavy grazing beast", ["back", "horn", "ox"]],
  ["a pale, winged thing the size of a cat", ["wing", "moth", "flit"]],
  ["a snake as thick as a tree trunk", ["coil", "serpent", "eel"]],
  ["a tall wading bird", ["strider", "heron", "bill"]],
  ["an armored crab as big as a cart", ["shell", "claw", "crab"]],
  ["a pack animal with a fox's face", ["hound", "fox", "prowler"]],
  ["a slow giant that looks like a hill", ["giant", "mound", "sleeper"]],
  ["a spider with a mask like markings", ["weaver", "spinner", "spider"]],
  ["a thin, upright shape with too many joints", ["walker", "reacher", "man"]],
  ["a swarm that moves as one body", ["swarm", "cloud", "chorus"]],
  ["a deer with a second set of eyes", ["stag", "hart", "watcher"]],
  ["a huge cat with no tail", ["cat", "pouncer", "lynx"]],
  ["a floating bell of clear skin", ["lantern", "bell", "drifter"]],
  ["a toad the size of a horse", ["toad", "croaker", "gulper"]],
  ["a burrowing worm with a ring of teeth", ["worm", "borer", "maw"]],
];

const THREATS: Record<string, readonly string[]> = {
  harmless: [
    "steals food and shiny things, and nothing else",
    "is only dangerous to {goods}",
    "startles easily and tramples whatever is behind it",
    "follows travelers home and refuses to leave",
    "eats anything made of paper",
    "makes a cry that brings worse things",
    "gives a rash that lasts a week",
    "gets into walls and is impossible to get out",
  ],
  dangerous: [
    "drags its prey away to eat alone",
    "spits something that burns through leather",
    "strikes from above, once, and then waits",
    "hunts in pairs, and one is always hidden",
    "copies voices to split up a group",
    "has a sting that numbs an arm for a day",
    "charges anything that carries a light",
    "drops from the ceiling onto the last person in line",
    "surrounds a camp and waits for sleep",
    "fights hardest when its nest is near",
  ],
  deadly: [
    "can empty a village in a night",
    "gets back up unless it is burned",
    "breaks walls to reach what it has smelled",
    "turns weapons aside unless they strike the throat",
    "learns from every fight it survives",
    "leaves one survivor each time",
    "breathes a cold that stops hearts",
    "has already beaten everyone {authority} sent",
    "grows stronger with every kill",
    "makes those who look at it forget to run",
  ],
};

export const creatureGenerator: Generator = {
  slug: "creatures",
  title: "Creature generator",
  noun: "creature",
  lede: "Beasts and monsters with habits, warning signs, and a weakness somebody could find.",
  metaTitle: "Monster and Creature Generator",
  metaDescription:
    "Free monster generator for computer RPGs, novels, and tabletop games, with habits, warning signs, and a weakness to discover. No account needed.",
  options: [
    SETTING_OPTION,
    {
      key: "habitat",
      label: "Found in",
      choices: [
        { value: "any", label: "Anywhere" },
        { value: "forest", label: "Forest" },
        { value: "water", label: "Water and marsh" },
        { value: "heights", label: "Mountains and ice" },
        { value: "dry", label: "Desert and ash" },
        { value: "under", label: "Underground" },
        { value: "town", label: "Towns and ruins" },
      ],
    },
    {
      key: "danger",
      label: "Danger",
      choices: [
        { value: "any", label: "Any" },
        { value: "harmless", label: "Mostly harmless" },
        { value: "dangerous", label: "Dangerous" },
        { value: "deadly", label: "Deadly" },
      ],
    },
  ],
  parts: [
    {
      key: "name",
      label: "Name",
      follows: "body",
      write: ({ random, options, followed }) => {
        const nouns = followed.nouns!.split(" ");
        for (;;) {
          const place = random.pick(linesOf(HABITAT_WORDS, options.habitat));
          const noun = random.pick(nouns);
          const quality = random.pick(
            "black crowned glass gray hollow laughing lesser pale red silent spotted weeping white".split(
              " ",
            ),
          );
          const name = capitalize(
            random.pick([
              `${place}${noun}`,
              `${place} ${noun}`,
              `${quality} ${place}${noun}`,
            ]),
          );
          const repeats = place === noun || place === quality;
          // "ssh" and the like, where the two words run together badly.
          const tripled = /(.)\1\1/.test(name);
          if (!repeats && !tripled && isSafeName(name)) return { text: name };
        }
      },
    },
    {
      key: "body",
      label: "Looks",
      write: ({ random }) => {
        const [body, nouns] = random.pick(BODIES);
        const covering = random.pick([
          "covered in wet black fur",
          "with skin like old bark",
          "with scales that click when it moves",
          "whose bones show faintly through its skin",
          "covered in pale feathers",
          "with stripes that shift in the light",
          "draped in what looks like torn cloth",
          "with a smell of hot metal",
          "marked with rings of blue light",
          "with stones grown into its hide",
          "that has no eyes at all",
          "with a mouth that opens sideways",
          "that casts no shadow",
          "with small, careful hands",
        ]);
        return {
          text: sentence(`${body}, ${covering}`),
          facts: { nouns: nouns.join(" ") },
        };
      },
    },
    linePart({ key: "behavior", label: "Behavior" }, [
      "follows the same path every night",
      "collects {goods} and arranges them in circles",
      "sleeps for a year and wakes hungry",
      "only moves when nobody is looking at it",
      "raises its young inside {site}",
      "will not cross running water",
      "mourns its dead and remembers who did it",
      "keeps smaller animals as if they were pets",
      "comes closer when it hears singing",
      "marks its territory with scratched lines that look like writing",
      "gathers wherever {event} left something behind",
      "hunts by warmth and ignores the cold",
      "is active only in the hour before dawn",
      "waits beside roads as though expecting someone",
      "imitates whatever it ate last",
      "travels toward {site} every year, and nobody knows why",
    ]),
    linePart({ key: "threat", label: "Threat" }, ({ options }) =>
      linesOf(THREATS, options.danger),
    ),
    linePart({ key: "sign", label: "Warning signs" }, [
      "every bird goes quiet",
      "small bones stacked in neat piles",
      "frost on the inside of windows",
      "a sweet smell, like fruit about to turn",
      "tracks that begin and end in the open",
      "dogs that refuse to go outside",
      "water that trembles in the cup",
      "scratches at the height of a person's head",
      "a clicking sound that answers itself",
      "missing {goods}, and nothing else touched",
      "lights that dim one after another",
      "a trail of shed skin leading to {site}",
      "footprints that stop beside the bed",
      "a low note that people feel in their teeth",
    ]),
    linePart({ key: "weakness", label: "Weakness" }, [
      "can't bear to be near {goods}",
      "is nearly blind in bright light",
      "never attacks anyone who stands completely still",
      "loses interest if offered food",
      "is slow to turn around",
      "obeys a whistle that {person} still remembers",
      "grows sluggish in the cold",
      "has a soft place under the jaw",
      "panics at its own reflection",
      "can't follow anyone uphill",
      "is lost without its mate",
      "will always protect its young first",
      "is confused by drums",
      "can be tamed, with great patience",
    ]),
    linePart({ key: "origin", label: "What people say about it" }, [
      "it was made by {authority} and got away",
      "there were none before {event}",
      "{person} swears it spoke",
      "it used to be a person from {site}",
      "seeing one means a death in the family",
      "it guards {thing}",
      "{authority} pays well for a live one",
      "it is the last of its kind, and it knows",
      "its bones cure fever, which is not true",
      "{crew} feeds it",
      "it only takes people who broke a promise",
      "children who are not afraid of it come back safe",
      "it came looking for something that was stolen",
      "there is only one, and it is very old",
    ]),
    linePart({ key: "secret", label: "Secret", secret: true }, [
      "it is a frightened young one, and the parent is close",
      "it is trying to warn people about {danger}",
      "{authority} releases one whenever people ask questions",
      "it is guarding a way to {thing}",
      "killing it would make {danger} far worse",
      "it returns to {name}, who raised it",
      "it is bound to {site} and could be set free",
      "{crew} faked the last three attacks",
      "it understands every word",
      "it is dying, and so is everything that depends on it",
    ]),
  ],
  targets: ["ITEM", "CHARACTER", "LORE"],
  uses: [
    {
      title: "Computer RPGs",
      text: "Place the warning signs a room or two before the fight, so that a player who pays attention arrives prepared.",
    },
    {
      title: "Novels",
      text: "What people say about it can be wrong. Let the reader hear the rumor long before anyone sees the creature.",
    },
    {
      title: "Tabletop games",
      text: "Borrow the numbers of a creature you already have, and change its behavior and weakness. Players will treat it as new.",
    },
  ],
};
