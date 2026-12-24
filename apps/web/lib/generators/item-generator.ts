import { drawName } from "./names";
import {
  inventedName,
  SETTING_OPTION,
  settingOf,
  type Setting,
} from "./settings";
import { linePart } from "./templates";
import { sentence, titleCase } from "./text";
import type { Generator } from "./types";

type Kind = "weapon" | "clothing" | "tool" | "jewelry" | "record" | "supply";

const words = (list: string) => list.split(", ");

/** What an item can be. Each is a noun that reads well after a describing word. */
const BASES: Record<Kind, Record<Setting, readonly string[]>> = {
  weapon: {
    fantasy: words(
      "longsword, dagger, war hammer, hunting bow, spear, throwing axe, staff, sling, halberd, rapier",
    ),
    space: words(
      "pulse pistol, stun baton, plasma cutter, rail rifle, boarding axe, sonic lance, folding blade, net launcher, shock glove, drone swarm",
    ),
    ruins: words(
      "crossbow, machete, nail bat, flare gun, hunting rifle, sharpened shovel, slingshot, fire axe, chain, harpoon",
    ),
  },
  clothing: {
    fantasy: words(
      "cloak, helm, pair of boots, shield, leather coat, mail shirt, mask, pair of gloves, hood, belt",
    ),
    space: words(
      "pressure suit, visor, pair of mag boots, flight jacket, shield emitter, helmet, thermal cape, pair of work gloves, rebreather, exosuit frame",
    ),
    ruins: words(
      "gas mask, raincoat, pair of army boots, riot shield, welding helmet, patched vest, wool hat, tool belt, dust cloak, bicycle helmet",
    ),
  },
  tool: {
    fantasy: words(
      "lantern, compass, rope, spyglass, set of lockpicks, whistle, hourglass, shovel, fishing rod, mirror",
    ),
    space: words(
      "scanner, repair drone, grappling line, translator, beacon, multitool, tracking dart, holo projector, door key, signal jammer",
    ),
    ruins: words(
      "hand radio, flashlight, crowbar, water filter, bicycle, pair of binoculars, camp stove, rope ladder, bolt cutter, geiger counter",
    ),
  },
  jewelry: {
    fantasy: words(
      "ring, amulet, crown, brooch, bracelet, pair of earrings, signet, pendant, hair comb, chain of office",
    ),
    space: words(
      "neural band, identity ring, memory pendant, command badge, ear cuff, light bracelet, colony medal, coded brooch, crystal implant, captain's pin",
    ),
    ruins: words(
      "wedding ring, dog tag, pocket watch, bottle cap necklace, brass badge, locket, wire bracelet, glass pendant, school medal, key necklace",
    ),
  },
  record: {
    fantasy: words(
      "spellbook, diary, map, scroll, ledger, songbook, letter, deck of cards, painted portrait, calendar",
    ),
    space: words(
      "data core, flight log, star chart, sealed message, black box, medical record, music archive, contract, simulation, field guide",
    ),
    ruins: words(
      "notebook, road map, photo album, cassette tape, field manual, cookbook, phone, ration book, set of blueprints, comic book",
    ),
  },
  supply: {
    fantasy: words(
      "potion, loaf of bread, bottle of wine, jar of honey, healing salve, vial of ink, pouch of seeds, candle, tin of tea, cooking pot",
    ),
    space: words(
      "medical patch, ration bar, vial of nanites, coolant flask, oxygen cell, seed capsule, stimulant, power cell, tin of coffee, burn gel",
    ),
    ruins: words(
      "first aid kit, can of peaches, bottle of pills, jar of moonshine, bar of soap, bag of seeds, fuel can, battery pack, water flask, box of matches",
    ),
  },
};
const KINDS = Object.keys(BASES) as Kind[];

const QUALITIES =
  "borrowed bright careful common crooked daring drowsy faithful final forgotten gentle hollow honest hungry jealous last loyal lucky merciful midnight patient quiet reluctant restless second silent singing sleepless solemn stubborn thirsty truthful unfinished unlucky unpaid wandering watchful weeping winter".split(
    " ",
  );
const OWNERS =
  "archivist baker beggar captain cartographer collector diver exile ferryman gambler gardener geologist hermit hunter judge keeper mechanic messenger miner painter pilgrim pilot queen sailor scholar smuggler stranger surgeon thief traitor traveler wanderer warden widow".split(
    " ",
  );
const SUBJECTS = words(
  "borrowed time, drifting snow, echoes, endings, far shores, good company, busy hands, late arrivals, long roads, low tide, old debts, open doors, plain speaking, quiet hours, rain, salt, second chances, small mercies, warm water, the last ferry, the long way home, four rivers, warm stones, winter evenings",
);

/** What an item does, with lists of their own for kinds the rest wouldn't suit. */
const EFFECTS: Record<
  Setting,
  { any: readonly string[] } & Partial<Record<Kind, readonly string[]>>
> = {
  fantasy: {
    any: [
      "glows when somebody nearby tells a lie",
      "lets its owner breathe under water until sunset",
      "points toward the nearest running water",
      "makes the carrier impossible to remember for an hour",
      "stays warm enough to sleep beside in snow",
      "repeats the last words spoken near it",
      "opens any door that was locked in anger",
      "heals a small wound once a day",
      "hums to warn of {danger}",
      "lets the holder understand one animal",
      "makes a circle of silence ten steps wide",
      "shows how a thing was broken",
      "returns to its owner at dawn",
      "slows any fall",
      "lets two people share a dream",
      "never leaves a footprint behind",
      "keeps one person safe from fire",
      "can be thrown across a river and still land gently",
      "finds the shortest way out of any building",
      "makes a poor meal taste like a good one",
      "turns aside the first blow of any fight",
      "lets its owner hear a conversation three rooms away",
      "knots and unknots any rope on command",
      "keeps time perfectly, even when nobody else can",
      "grows lighter as the road grows longer",
    ],
  },
  space: {
    any: [
      "hides the carrier from cameras for thirty seconds",
      "talks to machines that have been switched off",
      "charges itself from footsteps",
      "copies the last door code used nearby",
      "keeps air clean in a sealed room for a day",
      "bends light around anything it touches",
      "warns of a hull breach ten seconds early",
      "stores one memory and plays it back",
      "makes the user weightless for a few breaths",
      "seals wounds and small leaks equally well",
      "finds any signal, including ones that stopped long ago",
      "maps a building by listening to it",
      "translates tone and intention as well as words",
      "sticks to any surface until told to let go",
      "overrides a lock once and then needs a week to rest",
      "shows where people stood an hour ago",
      "takes the shape of the last tool it touched",
      "keeps working in hard vacuum",
      "dims every light in a room when squeezed",
      "remembers the owner's hand and refuses any other",
      "turns waste heat into half a day of power",
      "measures the age of anything it is held against",
      "goes silent when someone is listening in",
      "sends one short message that can't be traced",
      "draws a line of light toward the nearest exit",
    ],
    record: [
      "names somebody at {authority} who took a bribe",
      "gives the position of {site}, which is on no chart",
      "plays one more second each time it is opened",
      "proves who was at {site} during {event}",
      "unlocks any door built before {event}",
      "answers questions in the voice of its author",
      "updates itself, though nobody is sending anything",
      "shows a route around {danger}",
      "holds a working copy of someone's mind",
      "grants its owner a berth on any ship",
    ],
    supply: [
      "keeps one person alive for a week",
      "closes a wound in seconds",
      "lets the user breathe thin air for an hour",
      "wakes anyone, from anything",
      "dulls pain and most common sense",
      "makes the user invisible to heat sensors",
      "sharpens hearing until every engine has a name",
      "cures the sickness that began after {event}",
      "lets the user go three days without sleep",
      "passes every customs scan as something else",
    ],
  },
  ruins: {
    any: [
      "still works, which nothing else does",
      "is worth a month of {goods} at any market",
      "marks its owner as a friend of {crew}",
      "gets its owner through any gate held by {authority}",
      "can be mended with wire and patience",
      "has a hidden compartment",
      "makes strangers a little more polite",
      "has saved three lives, by its owner's count",
      "floats, which has mattered twice",
      "is ordinary enough that no guard looks at it",
      "can be traded back to {crew} for a favor",
    ],
    weapon: [
      "can be reloaded with almost anything",
      "makes a noise that ends most fights early",
      "stays sharp without any care",
      "takes apart to fit in a coat",
      "doubles as a decent climbing tool",
      "has never missed, according to its last three owners",
      "is quiet enough to use twice",
      "is recognized and feared by {crew}",
    ],
    clothing: [
      "keeps the dust out better than anything newer",
      "stops a knife, and once a bullet",
      "looks official enough to give orders in",
      "keeps its owner warm through a night outside",
      "hides its owner in any ruin",
      "sheds rain that burns",
      "has room for a week of {goods}",
      "smells wrong to dogs, who stay away",
    ],
    tool: [
      "runs for a week on one charge",
      "folds small enough to hide in a boot",
      "picks up a broadcast that nobody else hears",
      "gets through most doors in under a minute",
      "does the work of three people",
      "gives warning of {danger}, most of the time",
      "works in the dark and in the rain",
      "can be traded for a night's shelter anywhere",
    ],
    jewelry: [
      "opens a locker at {site}",
      "proves its owner was at {site} before {event}",
      "gets a free meal from {authority}",
      "has a blood type and an address inside",
      "makes older people trust its owner",
      "is one half of a pair used to identify messengers",
      "has a tiny compass set in the back",
      "will buy passage with {crew}",
    ],
    record: [
      "leads to a supply cache, for anyone who can read it",
      "explains how to repair a water pump",
      "lists everyone who was let into {site}",
      "shows the roads as they were before {event}",
      "teaches twenty ways to cook the same beans",
      "names the people who planned {event}",
      "has working codes for {site} in the margins",
      "makes everyone who sees it homesick",
    ],
    supply: [
      "keeps four people going for a day",
      "treats an infection nothing else will",
      "buys a week of peace with {crew}",
      "tastes exactly like the world before",
      "is still sealed, against all odds",
      "can be used as money anywhere",
      "gets a stubborn engine running",
      "is enough to start over with, if used carefully",
    ],
  },
};

export const itemGenerator: Generator = {
  slug: "items",
  title: "Item generator",
  noun: "item",
  lede: "Weapons, clothing, tools, and keepsakes with a use, a drawback, and a past.",
  metaTitle: "Magic Item and Loot Generator",
  metaDescription:
    "Free item generator for computer RPGs, novels, and tabletop games: magic items, sci-fi gear, and scavenged loot with a drawback and a history. No account needed.",
  options: [
    SETTING_OPTION,
    {
      key: "kind",
      label: "Kind of item",
      choices: [
        { value: "any", label: "Any" },
        { value: "weapon", label: "Weapon" },
        { value: "clothing", label: "Clothing or armor" },
        { value: "tool", label: "Tool" },
        { value: "jewelry", label: "Jewelry or badge" },
        { value: "record", label: "Book or record" },
        { value: "supply", label: "Food or medicine" },
      ],
    },
  ],
  parts: [
    {
      key: "name",
      label: "Name",
      follows: "looks",
      write: ({ random, options, followed }) => {
        const base = followed.base!;
        const draw = () => {
          const maker = inventedName(settingOf(options), random);
          return random.pick([
            titleCase(`the ${random.pick(QUALITIES)} ${base}`),
            titleCase(`the ${random.pick(OWNERS)}'s ${base}`),
            // "Loaf of Bread of Old Debts" would be one "of" too many.
            titleCase(
              base.includes(" of ")
                ? `the ${random.pick(QUALITIES)} ${base}`
                : `${base} of ${random.pick(SUBJECTS)}`,
            ),
            `${maker}'s ${titleCase(base)}`,
          ]);
        };
        return { text: drawName(draw) };
      },
    },
    {
      key: "looks",
      label: "What it is",
      write: ({ random, options }) => {
        const setting = settingOf(options);
        const kind = KINDS.find((one) => one === options.kind);
        const chosen = kind ?? random.pick(KINDS);
        const base = random.pick(BASES[chosen][setting]);
        const look = random.pick([
          "worn",
          "heavy",
          "beautiful",
          "plain",
          "scratched",
          "carefully repaired",
          "small",
          "strange",
          "well made",
          "faded",
        ]);
        const detail = random.pick([
          "with a name scratched out",
          "wrapped in blue thread",
          "marked with a row of tiny stars",
          "that is cold to the touch",
          "with somebody's initials on it",
          "stained along one side",
          "that smells faintly of smoke",
          "with one part clearly newer than the rest",
          "marked with a maker's stamp nobody recognizes",
          "that is lighter than it looks",
          "with a crack mended in gold",
          "decorated with a pattern of leaves",
          "that seems to have been made for a giant",
          "with a warning written in small letters",
        ]);
        return {
          text: sentence(`a ${look} ${base} ${detail}`),
          facts: { base, kind: chosen },
        };
      },
    },
    linePart(
      { key: "does", label: "What it does", follows: "looks" },
      ({ options, followed }) => {
        const effects = EFFECTS[settingOf(options)];
        return [...(effects[followed.kind as Kind] ?? []), ...effects.any];
      },
    ),
    linePart({ key: "drawback", label: "Drawback" }, [
      "only works for someone who has lied that day",
      "gets heavier each time it is used",
      "attracts the attention of {crew}",
      "has to be repaired with {goods}",
      "can't be given away, only stolen",
      "works half as well for each new owner",
      "makes a sound that carries a long way",
      "leaves its user exhausted until the next day",
      "stops working near {site}",
      "makes its owner dream of {event}",
      "is illegal to own, according to {authority}",
      "will break for good at the worst moment",
      "takes a memory in exchange, always a small one",
      "can be used three more times",
      "leaves a mark on the hand that uses it",
      "works better the more its owner has to lose",
      "needs a full day of rest between uses",
      "is only half of a pair",
      "draws questions at every gate",
      "needs both hands, whatever the size",
      "can't be hidden, because it hums",
      "makes its owner tell the truth for an hour",
      "loses its strength during bad weather",
      "has to be asked politely, and out loud",
      "only works when somebody else is watching",
      "smells faintly of smoke for a week after",
      "points out its owner's mistakes, in a way",
      "is worth more to {crew} than its owner is",
    ]),
    linePart({ key: "history", label: "History" }, [
      "made by {name}, who never made another",
      "carried through {event} and out the other side",
      "won in a bet with {person}",
      "pulled out of {site} by {crew}",
      "taken from {authority}, who still list it as missing",
      "passed down by a family that has forgotten why",
      "found beside {name}, who could not explain it",
      "ordered by {authority} and never paid for",
      "traded for {goods} by {person}",
      "one of twelve, and the only one ever seen",
      "used once, during {event}, and then hidden",
      "buried with {name} and somehow back again",
      "copied from {thing}, badly at first",
      "left behind in a hurry by {crew}",
      "mended so often that little of the first one is left",
      "lost at {site} and found by {person}",
      "given to {name} as an apology that was not accepted",
      "sold three times in one night after {event}",
      "made as a joke, and then it worked",
      "kept in a drawer by {name} for forty years",
      "smuggled out of {site} inside a sack of {goods}",
      "the prize in a contest that {authority} cancelled",
      "described in a letter by {name}, with one detail wrong",
      "part of a set that {event} scattered",
    ]),
    linePart({ key: "where", label: "Where it is now" }, [
      "in the hands of {person} who thinks it is worthless",
      "at the bottom of a crate in {site}",
      "on display at {site}, where a copy would do",
      "up for auction, and {crew} means to win",
      "locked away by {authority}",
      "carried openly by {name}",
      "guarded by a stray dog",
      "in a shop window, priced far too low",
      "being used to prop up a table",
      "hidden behind a loose brick at {site}",
      "in a parcel addressed to {name}",
      "for sale, if the buyer can name its last owner",
      "in the pocket of a coat left at {site}",
      "on a high shelf, behind the {goods}",
      "pawned by {name}, who has lost the ticket",
      "in the possession of {crew}, who use it every day",
      "sealed in a box marked as {goods}",
      "at {site}, exactly where it was dropped",
      "on loan from {name}, who wants it back",
      "in the evidence room of {authority}",
      "half buried on the road to {site}",
      "with {person}, who will not sell but might gamble",
      "hanging above a bar as decoration",
      "somewhere on the way to {authority}, a week overdue",
    ]),
    linePart({ key: "secret", label: "Secret", secret: true }, [
      "it is part of {thing}",
      "it belongs to {name}, who is alive and looking",
      "{authority} can tell where it is at all times",
      "it was made to do harm and has been waiting",
      "it is a fake, and the maker knows where the real one is",
      "it caused {event}",
      "it works better at {site}, and dangerously so",
      "it has been listening",
      "the drawback can be removed, for a price {crew} will name",
      "it opens something at {site}",
      "its first owner is still inside it, in a way",
      "whoever carries it will be blamed for {event}",
      "{name} made a second one, and it is better",
      "it was stolen from {crew}, and they have kept count of the days",
      "it only seems to work, and belief does the rest",
      "the maker's mark is a map to {site}",
      "{authority} wants it found by the wrong person",
      "it stops working on the day {name} dies",
      "it was never lost, only lent",
      "it is worth nothing without {thing}",
      "{person} has been following it for years",
      "the history is true, except for who won",
    ]),
  ],
  targets: ["ITEM"],
  uses: [
    {
      title: "Computer RPGs",
      text: "Loot that players remember does one thing well and costs something to use. The drawback is where the interesting choice comes from.",
    },
    {
      title: "Novels",
      text: "Give the item to the character with the least reason to have it, and let the history arrive in the person of its last owner.",
    },
    {
      title: "Tabletop games",
      text: "Hand out the first three lines and keep the secret. The rules for what it does are yours to set for your system.",
    },
  ],
};
