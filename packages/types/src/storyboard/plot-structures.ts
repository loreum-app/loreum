/** One beat of a structure. */
export interface PlotBeat {
  name: string;
  /** What the beat is for. Plain text: `[[links]]` in it lead nowhere. */
  guidance: string | null;
  /**
   * Where the beat usually falls in the story, from 0 (the start) to 1 (the
   * end). Null for a step with no place in the story.
   */
  targetPosition: number | null;
}

/** Limits the API enforces and the editors respect. */
export const PLOT_STRUCTURE_LIMITS = {
  beats: 60,
  name: 100,
  description: 2000,
  beatName: 200,
  guidance: 2000,
} as const;

export const BUILT_IN_PLOT_STRUCTURE_KEYS = [
  "HEROS_JOURNEY",
  "SAVE_THE_CAT",
  "SNOWFLAKE_METHOD",
] as const;
export type BuiltInPlotStructureKey =
  (typeof BUILT_IN_PLOT_STRUCTURE_KEYS)[number];

export interface BuiltInPlotStructure {
  key: BuiltInPlotStructureKey;
  name: string;
  description: string;
  beats: readonly PlotBeat[];
}

/** A structure the writer made. It belongs to one world. */
export interface PlotStructure {
  id: string;
  projectId: string;
  name: string;
  description: string | null;
  beats: PlotBeat[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Whether a writer has written something in a plot point, as opposed to a
 * beat copied from a structure and left as it came. A copied beat's title
 * equals its label, so a title of the writer's own counts, as do a
 * description and a link. `linked` says whether the point links to a scene,
 * event, place, or entity that the reader may see.
 */
export function isPlotPointWritten(point: {
  title: string;
  label: string | null;
  description: string | null;
  linked: boolean;
}): boolean {
  const normalized = (text: string | null) => text?.trim().toLowerCase();
  return (
    point.linked ||
    Boolean(point.description?.trim()) ||
    normalized(point.title) !== normalized(point.label)
  );
}

const beat = (
  name: string,
  guidance: string,
  targetPosition: number | null = null,
): PlotBeat => ({ name, guidance, targetPosition });

/**
 * The structures every world can start a plotline from. Beat names are the
 * ones writers know; the guidance is Loreum's own wording.
 *
 * Save the Cat's positions are the percentages published for novels, because
 * places are counted in words. For a beat that covers a stretch of the story,
 * the position is the middle of the stretch. The Hero's Journey has no
 * positions: its stages can move, and no published version places them.
 */
export const BUILT_IN_PLOT_STRUCTURES: readonly BuiltInPlotStructure[] = [
  {
    key: "HEROS_JOURNEY",
    name: "Hero's Journey",
    description:
      "An outline for adventures. A hero leaves an ordinary life, faces a trial that changes them, and comes home. It has twelve stages.",
    beats: [
      beat(
        "Ordinary World",
        "Show how the hero lives before anything happens, and what is missing from that life. Readers measure every later change against this.",
      ),
      beat(
        "Call to Adventure",
        "Something arrives that the hero can't treat as normal: a problem, an offer, or a threat. Make clear what they could win or lose.",
      ),
      beat(
        "Refusal of the Call",
        "The hero hesitates, says no, or tries to hand the problem to someone else. Use the reason to show what they are afraid of.",
      ),
      beat(
        "Meeting with the Mentor",
        "Someone or something gives the hero what they need to begin: advice, training, a tool, or a push. It can be a person, a memory, or a book.",
      ),
      beat(
        "Crossing the First Threshold",
        "The hero commits and enters a place or situation with different rules. After this, going back to the old life is no longer simple.",
      ),
      beat(
        "Tests, Allies, Enemies",
        "The hero learns how the new world works by getting things right and wrong. Let readers see who can be trusted and who stands in the way.",
      ),
      beat(
        "Approach to the Inmost Cave",
        "The hero gets close to the most dangerous place or question in the story. Plans are made, doubts return, and the group is put under strain.",
      ),
      beat(
        "Ordeal",
        "The hero faces their greatest fear and comes close to losing everything. Some part of who they were should not survive it.",
      ),
      beat(
        "Reward",
        "Having come through, the hero gains what they were after, or something better: an object, a truth, or a reconciliation. Give them a moment to take it in.",
      ),
      beat(
        "The Road Back",
        "The hero turns toward home or the final goal, and what they did has consequences. Raise the pace with a pursuit, a deadline, or a hard choice.",
      ),
      beat(
        "Resurrection",
        "One last test, with the most at stake, asks the hero to prove the change is real. They win or lose by acting as the person they have become.",
      ),
      beat(
        "Return with the Elixir",
        "The hero comes back with something that helps others: a cure, knowledge, or a new way to live. Show the familiar world again and how it differs.",
      ),
    ],
  },
  {
    key: "SAVE_THE_CAT",
    name: "Save the Cat",
    description:
      "Blake Snyder's outline for screenplays, which writers also use for novels and games. It has fifteen story moments, each with a usual place, such as a big turn halfway through.",
    beats: [
      beat(
        "Opening Image",
        "Give one clear picture of the main character's life as it is now. The last beat will answer it.",
        0.005,
      ),
      beat(
        "Theme Stated",
        "Let someone, often in passing, say what the main character needs to learn. The main character doesn't understand it yet.",
        0.05,
      ),
      beat(
        "Set-Up",
        "Introduce the main character's world, the people in it, and what is going wrong. Show why staying the same would cost them.",
        0.055,
      ),
      beat(
        "Catalyst",
        "One event breaks the routine: news, a meeting, a loss, a discovery. It happens to the main character, and it can't be undone.",
        0.1,
      ),
      beat(
        "Debate",
        "The main character wonders what to do, prepares, or resists. Turn their doubt into a question that readers want answered.",
        0.15,
      ),
      beat(
        "Break into Two",
        "The main character chooses to act and leaves the old situation behind. Make it their own decision, even if it is made for the wrong reason.",
        0.2,
      ),
      beat(
        "B Story",
        "Bring in a second storyline, often a friendship or a romance. Through it, the main character comes to understand the theme.",
        0.22,
      ),
      beat(
        "Fun and Games",
        "Deliver what the story's premise promised. The main character does well or badly in the new situation, and readers enjoy watching.",
        0.35,
      ),
      beat(
        "Midpoint",
        "A big win or a big loss changes what the story is about. The stakes rise, and the main character can no longer treat this lightly.",
        0.5,
      ),
      beat(
        "Bad Guys Close In",
        "Pressure builds from outside, and flaws and quarrels do damage from within. If the midpoint was a win, things now fall apart; if it was a loss, hope grows on shaky ground.",
        0.625,
      ),
      beat(
        "All Is Lost",
        "The main character reaches the lowest point. Something or someone is gone for good, and the old way of coping has failed.",
        0.75,
      ),
      beat(
        "Dark Night of the Soul",
        "Stay with the loss. The main character takes in what happened and begins to see the truth they have been avoiding.",
        0.775,
      ),
      beat(
        "Break into Three",
        "With what they have learned, often thanks to the second storyline, the main character sees what must be done and decides to do it.",
        0.8,
      ),
      beat(
        "Finale",
        "The main character carries out the new plan, meets a setback, and wins or fails by using what they learned. Close the open storylines.",
        0.895,
      ),
      beat(
        "Final Image",
        "Give one last picture that mirrors the first, so that readers can see what has changed.",
        0.995,
      ),
    ],
  },
  {
    key: "SNOWFLAKE_METHOD",
    name: "Snowflake Method",
    description:
      "Randy Ingermanson's way to plan a story in ten steps. You start with one sentence and grow it into a paragraph, then characters, then scenes. The steps are work to do, so they have no place in the story.",
    beats: [
      beat(
        "One-sentence summary",
        "Say what the novel is about in one short sentence. Leave out names, and join the personal stakes to the larger ones.",
      ),
      beat(
        "One-paragraph summary",
        "Grow the sentence into about five: the situation, three disasters that each make things worse, and the ending.",
      ),
      beat(
        "Character summaries",
        "Write a page for each main character: their name, what they want, why they want it, what stops them, how they change, and their own version of the story in brief.",
      ),
      beat(
        "One-page synopsis",
        "Turn each sentence of the paragraph summary into a paragraph. End every one but the last on a setback.",
      ),
      beat(
        "Character synopses",
        "Tell the story again as each important character lives it: about a page for main characters and half a page for the others.",
      ),
      beat(
        "Four-page synopsis",
        "Expand each paragraph of the one-page synopsis to about a page. Work out the larger decisions, and correct earlier steps where they no longer fit.",
      ),
      beat(
        "Character charts",
        "Record everything worth knowing about each character, such as history, habits, and appearance, and above all how they will be different at the end.",
      ),
      beat(
        "Scene list",
        "List every scene the story needs, one line each, with whose point of view it takes and what happens in it.",
      ),
      beat(
        "Scene descriptions",
        "Write a few paragraphs about each scene, with its conflict and any lines of dialogue you already hear. Some writers skip this step.",
      ),
      beat(
        "First draft",
        "Write the novel, with the scene list beside you. Solve the small problems as you meet them, and update the plan when the story finds something better.",
      ),
    ],
  },
];
