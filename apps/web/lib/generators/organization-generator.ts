import { SETTING_OPTION, inventedName, settingOf } from "./settings";
import { linePart, linesOf } from "./templates";
import { titleCase } from "./text";
import type { Generator } from "./types";

const NOUNS: Record<string, readonly string[]> = {
  trade: [
    "company",
    "guild",
    "exchange",
    "cooperative",
    "partnership",
    "traders",
    "brokers",
    "carriers",
  ],
  order: [
    "order",
    "fellowship",
    "vigil",
    "chapter",
    "pilgrims",
    "keepers",
    "choir",
    "covenant",
  ],
  crime: [
    "ring",
    "crew",
    "hand",
    "collectors",
    "night market",
    "cousins",
    "syndicate",
    "knives",
  ],
  power: [
    "council",
    "guard",
    "assembly",
    "legion",
    "wardens",
    "office",
    "league",
    "tribunal",
  ],
  learning: [
    "society",
    "college",
    "archive",
    "institute",
    "circle",
    "surveyors",
    "observatory",
    "school",
  ],
};

const PURPOSES: Record<string, readonly string[]> = {
  trade: [
    "to control every route that carries {goods}",
    "to buy up {site} one share at a time",
    "to insure travelers against {danger}",
    "to move {goods} faster than {authority} can tax it",
    "to break {authority}'s hold on {goods}",
    "to find new markets beyond {site}",
  ],
  order: [
    "to guard {thing} until it is needed",
    "to make sure {event} never happens again",
    "to care for anyone who lost a home in {event}",
    "to keep a watch at {site}",
    "to carry out the last wish of {name}",
    "to forgive debts that nobody else will",
  ],
  crime: [
    "to steal from {authority} and get invited back",
    "to sell secrets to whoever pays in {goods}",
    "to smuggle people out past {authority}",
    "to own every debt in the city",
    "to recover {thing}, which they consider theirs",
    "to run the trade in {goods} that {authority} pretends not to see",
  ],
  power: [
    "to keep order after {event}",
    "to replace {authority} without anyone noticing",
    "to defend {site} from {danger}",
    "to collect what is owed to {authority}",
    "to unite people who agree only about {event}",
    "to decide who may enter {site}",
  ],
  learning: [
    "to learn what really happened during {event}",
    "to catalog everything found at {site}",
    "to understand {thing}, whatever the cost",
    "to teach what {authority} has banned",
    "to predict the next disaster like {event}",
    "to collect every story about {name}",
  ],
};

const ADJECTIVES =
  "amber ashen brass broken burning copper crooked crimson distant drowned eleventh empty even first folded gilded gray hidden honest iron last long narrow ninth open pale patient quiet scarlet second silent silver sleepless tidal twofold unbroken unseen upright veiled white wandering".split(
    " ",
  );
const EMBLEMS =
  "anchor arrow bell bridge candle compass crown door feather flame gate hammer harvest heron key ladder lantern ledger lens mask mirror moth needle oar river road scale seal shore spiral star thread threshold tide torch tower wheel".split(
    " ",
  );

export const organizationGenerator: Generator = {
  slug: "organizations",
  title: "Organization generator",
  noun: "organization",
  lede: "Guilds, orders, gangs, governments, and schools with a purpose, a leader, and a split forming inside.",
  metaTitle: "Faction and Guild Generator",
  metaDescription:
    "Free faction and guild generator for computer RPGs, novels, and tabletop games, with a name, purpose, leader, symbol, and secret. No account needed.",
  options: [
    SETTING_OPTION,
    {
      key: "kind",
      label: "Kind",
      choices: [
        { value: "any", label: "Any" },
        { value: "trade", label: "Guild or company" },
        { value: "order", label: "Order or faith" },
        { value: "crime", label: "Criminal" },
        { value: "power", label: "Government or army" },
        { value: "learning", label: "Scholars" },
      ],
    },
  ],
  parts: [
    {
      key: "name",
      label: "Name",
      follows: "purpose",
      write: ({ random, options, followed }) => {
        const noun = random.pick(linesOf(NOUNS, followed.kind));
        const adjective = random.pick(ADJECTIVES);
        const emblem = random.pick(EMBLEMS);
        const plural = noun.endsWith("s");
        const form = random.pick([
          `the ${adjective} ${noun}`,
          `the ${emblem} ${noun}`,
          `the ${noun} of the ${adjective} ${emblem}`,
          plural
            ? `the ${adjective} ${emblem} ${noun}`
            : `the ${inventedName(settingOf(options), random)} ${noun}`,
        ]);
        return { text: titleCase(form) };
      },
    },
    {
      key: "purpose",
      label: "Purpose",
      write: (context) => {
        const { random, options } = context;
        const kind = PURPOSES[options.kind!]
          ? options.kind!
          : random.pick(Object.keys(PURPOSES));
        const { text } = linePart(
          { key: "purpose", label: "Purpose" },
          PURPOSES[kind]!,
        ).write(context);
        return { text, facts: { kind } };
      },
    },
    linePart({ key: "leader", label: "Leader" }, [
      "{name}, who never wanted the post",
      "{name}, who founded it after {event}",
      "{name}, once {person}",
      "nobody has seen the leader since {event}",
      "{name}, chosen because each side thought the other would hate it",
      "a council of three who have not agreed on anything in years",
      "{name}, who is much kinder in person than in writing",
      "{name}, who inherited the seat and the enemies",
      "whoever holds {thing}, which is currently {name}",
      "{name}, elected every year without an opponent",
      "{person}, and nobody outside is told",
      "{name}, who took over by paying everyone's debts",
    ]),
    linePart(
      { key: "symbol", label: "Symbol" },
      [
        "{shape} on {ground}",
        "{shape}, worn {worn}",
        "{shape}, drawn in one line so that anyone can copy it",
        "{shape}, always slightly wrong on forgeries",
      ],
      {
        shape: [
          "an open hand",
          "a key with no teeth",
          "two circles that almost touch",
          "a candle burning at both ends",
          "a broken chain",
          "a bird facing backward",
          "an eye half closed",
          "a ladder with a missing rung",
          "a knot with no loose end",
          "a wave under a line",
          "a seven pointed star",
          "an empty chair",
          "a door standing open",
          "a tree with its roots showing",
        ],
        ground: [
          "deep green",
          "undyed cloth",
          "a black field",
          "faded yellow",
          "sea blue",
          "rust red",
          "plain steel",
          "white, kept very clean",
        ],
        worn: [
          "inside the collar",
          "as a ring",
          "on the left sleeve",
          "as a small tattoo",
          "on a coin kept in the shoe",
          "over the heart",
          "only at funerals",
          "on the back, where the wearer can't see it",
        ],
      },
    ),
    linePart({ key: "method", label: "How they work" }, [
      "favors now, repayment later, and everything written down",
      "small groups that never learn each other's names",
      "public kindness and private threats",
      "endless meetings and then one sudden decision",
      "members give up their old names",
      "they hire outsiders for anything dangerous",
      "they buy {goods} in bad years and sell in worse ones",
      "messages hidden in shipments of {goods}",
      "they let {authority} take the credit",
      "every member has to spend a winter at {site}",
      "they answer violence with paperwork",
      "they place friends inside {authority} and wait",
      "a free meal for anyone who will listen",
      "they never break a contract, so read it twice",
    ]),
    linePart({ key: "rival", label: "Rival" }, [
      "{authority}, who created them and regrets it",
      "{crew}, over control of {site}",
      "a splinter group that left after {event}",
      "{authority}, though the leaders dine together",
      "{crew}, who use the same symbol",
      "{name}, a former member with a long memory",
      "{authority}, over who owns {thing}",
      "their own younger members, who want to move faster",
      "{crew}, who offer better pay",
      "{person} who keeps winning in court",
    ]),
    linePart({ key: "trouble", label: "Trouble inside" }, [
      "the money for {goods} is gone, and three people had the key",
      "half of them want peace with {crew}",
      "new members joined for the wrong reason",
      "{name} and {name} both claim to be next in line",
      "the oldest members remember {event} differently",
      "somebody is selling their plans to {authority}",
      "they promised {thing} to two different people",
      "their safest meeting place is now {site}, which is not safe",
      "nobody can find the founding agreement",
      "they have grown too large to stay secret",
    ]),
    linePart({ key: "secret", label: "Secret", secret: true }, [
      "they caused {event}",
      "they lost {thing} years ago and guard an empty box",
      "their founder is alive and hiding at {site}",
      "{crew} works for them",
      "they are funded entirely by {authority}",
      "their leader is an impostor, and the inner circle knows",
      "the real purpose is to keep people away from {site}",
      "every member's file includes a way to ruin them",
      "they have already made a deal with {crew}",
      "they plan to disband once {thing} is found",
      "the first members were all prisoners",
      "they know when the next {goods} shortage will come, because they plan it",
    ]),
  ],
  targets: ["ORGANIZATION"],
  uses: [
    {
      title: "Computer RPGs",
      text: "Give two organizations the same rival and different methods, and the player has a real reason to join one over the other.",
    },
    {
      title: "Novels",
      text: "The trouble inside gives a character divided loyalty: someone can love the purpose and still have to leave.",
    },
    {
      title: "Tabletop games",
      text: "Let the party find the symbol first, in three unrelated places, before anyone tells them who uses it.",
    },
  ],
};
