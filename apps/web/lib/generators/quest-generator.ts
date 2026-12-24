import { SETTING_OPTION, settingOf, wordsFor } from "./settings";
import { linePart } from "./templates";
import { fill, sentence, titleCase } from "./text";
import type { Generator } from "./types";

type Kind = "find" | "rescue" | "solve" | "protect" | "deliver" | "stop";

/** Each goal names what the quest is about, which its title can use. */
const GOALS: Record<Kind, readonly string[]> = {
  find: [
    "find {thing} at {site}",
    "recover {thing} from {crew}",
    "reach {site} and bring back {thing} before {authority} does",
    "steal {thing} back from {authority}",
    "find both halves of {thing}, one of them at {site}",
  ],
  rescue: [
    "bring {person} home from {site}",
    "free {name} from {crew}",
    "get {person} out of {site} before {authority} gives up looking",
    "find the travelers who vanished near {site}",
    "trade {thing} to {crew} for the life of {name}",
  ],
  solve: [
    "find out who took {thing} from {site}",
    "learn why {site} was abandoned after {event}",
    "discover who is helping {crew}",
    "find out what really happened to {name} at {site}",
    "prove that {authority} knew about {thing}",
  ],
  protect: [
    "hold {site} until help arrives",
    "guard {name} on the road to {site}",
    "keep {thing} out of the hands of {crew}",
    "defend {site} from {danger}",
    "protect {person} who saw too much at {site}",
  ],
  deliver: [
    "carry {thing} to {site} without opening it",
    "take {goods} to {site} past {crew}",
    "deliver a message from {name} to {authority}",
    "escort {person} to {site} and back",
    "return {thing} to {site}, where it belongs",
  ],
  stop: [
    "stop {crew} from reaching {site}",
    "end {danger} at {site}",
    "break the deal between {crew} and {authority}",
    "destroy {thing} before anyone can use it",
    "bring {name} to justice for {event}",
  ],
};
const KINDS = Object.keys(GOALS) as Kind[];

/** Title endings for a quest about a person, a place, or an object. */
const TITLES = {
  thing: [
    "{it}",
    "A price for {it}",
    "The trouble with {it}",
    "Who holds {it}",
    "The hunt for {it}",
    "All for {it}",
    "Hands off {it}",
    "The weight of {it}",
    "A home for {it}",
    "The last owner of {it}",
    "Nobody wants {it}",
  ],
  site: [
    "The road to {it}",
    "What happened at {it}",
    "One night at {it}",
    "The last light at {it}",
    "No way back from {it}",
    "Below {it}",
    "Strangers at {it}",
    "Closing time at {it}",
    "The long way to {it}",
    "A light at {it}",
    "First through {it}",
  ],
  name: [
    "Looking for {it}",
    "A promise to {it}",
    "The word of {it}",
    "In the name of {it}",
    "What {it} knew",
    "The debts of {it}",
    "A place set for {it}",
    "Ask for {it}",
    "{it} was here",
    "The case against {it}",
    "Good news for {it}",
  ],
  none: [
    "Old promises",
    "A quiet favor",
    "Nobody else would go",
    "The wrong side of the river",
    "Friends in poor places",
    "Someone has to",
    "A long way for a short answer",
    "Paid in advance",
    "Three days' head start",
    "The honest thing to do",
    "Bad weather, good company",
    "What the river brought",
  ],
};
type Subject = keyof typeof TITLES;

const TITLE_SUBJECTS: readonly Subject[] = ["thing", "site", "name"];

export const questGenerator: Generator = {
  slug: "quests",
  title: "Quest generator",
  noun: "quest",
  lede: "A goal, someone who asks for it, a twist, and a choice with no easy answer.",
  metaTitle: "Quest and Plot Hook Generator",
  metaDescription:
    "Free quest generator for computer RPGs, novels, and tabletop games, with a quest giver, a twist, a choice, and a reward. No account needed.",
  options: [
    SETTING_OPTION,
    {
      key: "kind",
      label: "Kind of quest",
      choices: [
        { value: "any", label: "Any" },
        { value: "find", label: "Find something" },
        { value: "rescue", label: "Rescue someone" },
        { value: "solve", label: "Solve a mystery" },
        { value: "protect", label: "Protect" },
        { value: "deliver", label: "Deliver or escort" },
        { value: "stop", label: "Stop someone" },
      ],
    },
  ],
  parts: [
    {
      key: "title",
      label: "Title",
      follows: "goal",
      write: ({ random, followed }) => {
        const subjects = TITLE_SUBJECTS.filter((key) => followed[key]);
        const subject = subjects.length > 0 ? random.pick(subjects) : "none";
        const title = random.pick(TITLES[subject]);
        return {
          text: titleCase(title.replace("{it}", followed[subject] ?? "")),
        };
      },
    },
    {
      key: "goal",
      label: "Goal",
      write: ({ random, options }) => {
        const kind = KINDS.find((one) => one === options.kind);
        const goal = random.pick(GOALS[kind ?? random.pick(KINDS)]);
        const words = wordsFor(settingOf(options), random);
        const facts: Record<string, string> = {};
        const text = goal.replace(/\{(\w+)\}/g, (blank, key: string) => {
          facts[key] = fill(blank, words, random);
          return facts[key];
        });
        return { text: sentence(text), facts };
      },
    },
    linePart({ key: "giver", label: "Who asks" }, [
      "{person} who has already asked everyone else",
      "{name}, speaking for {authority}",
      "{person} who cries, and then bargains hard",
      "a letter signed by {name}, who died last year",
      "{person} who offers far too much money",
      "{name}, who would go alone if nobody helped",
      "a child with a handful of {goods}",
      "{authority}, in public, so that it is hard to refuse",
      "{person} who failed at the same task once",
      "{name}, who won't look anyone in the eye",
      "a notice on a door, half torn away",
      "{crew}, who can't be seen doing it themselves",
      "an old friend who has never asked for anything",
      "{person} who has mistaken the heroes for someone else",
    ]),
    linePart({ key: "obstacle", label: "In the way" }, [
      "{danger}",
      "{crew}, who arrived a day earlier",
      "{authority} has closed the only road",
      "the one guide who knows the way is {person} who hates company",
      "the way in opens once a night, for a few minutes",
      "every local has been told to say nothing",
      "it can only be done during the festival, in front of everyone",
      "{name}, who has good reasons to refuse",
      "the map is from before {event}",
      "weapons are taken at the gate by order of {authority}",
      "a rival group was hired for the same job",
      "getting in takes {goods}, and there is none left",
      "{danger}, but only for those who come armed",
      "the place is full of people who need help first",
    ]),
    linePart({ key: "twist", label: "Twist", secret: true }, [
      "the person who asked is behind it",
      "{crew} turns out to be telling the truth",
      "it was never lost; {name} hid it on purpose",
      "someone has already finished the job and is waiting to be thanked",
      "{authority} wants the quest to fail",
      "it has all happened before, during {event}",
      "the person in danger does not want to be saved",
      "the real target is {person} back where it all began",
      "there are two of them, and both seem genuine",
      "{name}, thought dead since {event}, opens the door",
      "succeeding will let {danger} loose",
      "the payment was stolen from the people being helped",
      "the villain asks for help, and means it",
      "the quest was a test set by {authority}",
    ]),
    linePart({ key: "choice", label: "Choice" }, [
      "tell the truth and ruin {person}, or keep quiet and let {authority} win",
      "save {name} or save what they came for",
      "hand it to {authority}, sell it to {crew}, or destroy it",
      "take the reward or give it to the families at {site}",
      "leave {crew} a way out or finish it here",
      "keep the promise made at the start, or break it for a good reason",
      "let the guilty person go, because everyone needs them",
      "help now and be late, or be on time and pass by",
      "blame {crew}, who did not do it, and stop a war",
      "forgive {name} or let the crowd decide",
      "share what they learned about {event}, or bury it again",
      "stay to rebuild {site}, or follow the trail while it is fresh",
    ]),
    linePart({ key: "reward", label: "Reward" }, [
      "a fair amount of {goods}, counted twice",
      "a favor from {authority}, in writing",
      "the friendship of {person} who knows everyone",
      "a safe place to stay near {site}",
      "the truth about {event}",
      "something {name} swore never to part with",
      "passage to anywhere, once",
      "half the {goods} promised, and an apology",
      "a key to {site}",
      "a debt forgiven that the heroes did not know they had",
      "a name, and where to find its owner",
      "the respect of {crew}, which may be a problem",
    ]),
    linePart({ key: "stakes", label: "If nobody does it" }, [
      "{authority} blames {person}, and the punishment is quick",
      "{crew} controls {site} by the end of the month",
      "the last of the {goods} is gone before winter",
      "{danger}, and by then nobody is left to help",
      "{name} goes alone and does not return",
      "people start to leave, and they don't come back",
      "someone worse finishes it",
      "the same thing happens at {site} next",
      "nothing, at first, which is the frightening part",
      "{authority} and {crew} settle it with violence",
      "everyone agrees to forget it, except {person}",
      "the lie about {event} becomes the official history",
    ]),
  ],
  targets: ["QUEST", "LORE"],
  uses: [
    {
      title: "Computer RPGs",
      text: "The choice is where the quest branches. Decide what each answer changes in the world, then write the dialogue that leads there.",
    },
    {
      title: "Novels",
      text: "Give the goal to one character and the twist to another, and make sure they travel together.",
    },
    {
      title: "Tabletop games",
      text: "Read the first three lines to your players and keep the rest. If they ignore the quest, the last line tells you what happens next.",
    },
  ],
};
