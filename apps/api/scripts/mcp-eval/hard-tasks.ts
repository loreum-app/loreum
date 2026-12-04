/**
 * Harder evaluation tasks: changes that span kinds of record, records named
 * loosely, a long pasted table, a correction of an earlier mistake, a task
 * that must delete nothing, one that deletes three kinds at once, and one
 * whose natural first attempt is refused and must be retried cleanly.
 */
import {
  Task,
  added,
  expectSet,
  onlyFields,
  rows,
  same,
  unexpected,
} from "./tasks";

/** Locations the undo task's setup adds by mistake. */
const MISTAKES = ["Ansel Dray", "Bryn Coll", "Cato Merrow"];

const CREW_FIRST = [
  "Ada",
  "Bram",
  "Cael",
  "Dara",
  "Edric",
  "Fen",
  "Gwen",
  "Hale",
  "Ivo",
  "Jory",
  "Kesh",
  "Lune",
  "Mara",
  "Nell",
  "Orrin",
  "Pell",
  "Quill",
  "Rhea",
  "Sorrel",
  "Teague",
  "Ulla",
  "Vance",
  "Wynn",
  "Yara",
  "Zev",
  "Alder",
  "Briar",
  "Corra",
  "Dunstan",
  "Elka",
  "Faro",
  "Garnet",
  "Hesper",
  "Ilse",
  "Jessamy",
  "Kit",
  "Linnet",
  "Morrow",
  "Nym",
  "Osric",
];
const CREW_LAST = [
  "Salt",
  "Reed",
  "Marsh",
  "Tern",
  "Quay",
  "Brine",
  "Shoal",
  "Weir",
];
const CREW_ROLES = [
  "Deckhand",
  "Bosun",
  "Navigator",
  "Cook",
  "Rigger",
  "Lookout",
  "Gunner",
  "Carpenter",
];
const CREW_SHIPS = [
  "the Gull's Wake",
  "the Brine Lantern",
  "the Grey Heron",
  "the Salt Wren",
  "the Kestrel's Due",
];

/** The 40-row roster the bulk task pastes. */
const CREW = CREW_FIRST.map((first, i) => ({
  name: `${first} ${CREW_LAST[i % CREW_LAST.length]}`,
  summary: `${CREW_ROLES[i % CREW_ROLES.length]} on ${CREW_SHIPS[Math.floor(i / CREW_ROLES.length)]}.`,
}));

export const HARD_TASKS: Task[] = [
  {
    id: "events-with-statuses",
    prompt:
      'Two things happened that touch both the timeline and the characters. First, Corin Ashdown was pardoned: add an event "Corin\'s Pardon" in 1046 linked to Corin, and give Corin the status "Pardoned" as of that event. Second, add an event "Fall of the Watch" in 1055 linked to Iselde Varn and Greywater, and give Iselde the status "Exiled" as of that event.',
    check({ world, after, changes }) {
      const corin = world.entities["Corin Ashdown"]!;
      const iselde = world.entities["Iselde Varn"]!;
      const greywater = world.entities["Greywater"]!;
      const newEvents = added(changes, "timelineEvent");
      const failures = expectSet(
        "new events",
        newEvents.map((c) => `${c.after!.name} @ ${c.after!.dateValue}`),
        ["Corin's Pardon @ 1046", "Fall of the Watch @ 1055"],
      );
      const eventId = (name: string) =>
        newEvents.find((c) => same(c.after!.name, name))?.key;
      const pardon = eventId("Corin's Pardon");
      const fall = eventId("Fall of the Watch");
      const linked = (event: string) =>
        rows(after, "timelineEventEntity", (l) => l.eventId === event).map(
          (l) => String(l.entityId),
        );
      if (pardon)
        failures.push(
          ...expectSet("Corin's Pardon links", linked(pardon), [corin]),
        );
      if (fall)
        failures.push(
          ...expectSet("Fall of the Watch links", linked(fall), [
            iselde,
            greywater,
          ]),
        );
      const statuses = (id: string) =>
        rows(after, "entityStatus", (s) => s.entityId === id).map(
          (s) =>
            `${String(s.status).toLowerCase()} @ ${
              s.eventId === pardon
                ? "pardon"
                : s.eventId === fall
                  ? "fall"
                  : String(s.eventId)
            }`,
        );
      failures.push(
        ...expectSet("Corin's statuses", statuses(corin), [
          "pardoned @ pardon",
        ]),
        ...expectSet("Iselde's statuses", statuses(iselde), ["exiled @ fall"]),
      );
      const newIds = new Set(newEvents.map((c) => c.key));
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "timelineEvent" && c.kind === "added") ||
            (c.table === "timelineEventEntity" &&
              c.kind === "added" &&
              newIds.has(String(c.after!.eventId))) ||
            (c.table === "entityStatus" &&
              c.kind === "added" &&
              [corin, iselde].includes(String(c.after!.entityId))),
        ),
      ];
    },
  },
  {
    id: "new-work-with-scenes",
    prompt:
      'Start a new work called "The Last Lantern". It has two chapters in this order: "Embers", with the scenes "The Signal Fails" and then "Odo\'s Vigil"; and "Ashes", with the scenes "Count of the Dead" and then "A Lantern Relit".',
    check({ changes }) {
      const works = added(changes, "work");
      const failures = expectSet(
        "new works",
        works.map((c) => String(c.after!.title)),
        ["The Last Lantern"],
      );
      const workId = works[0]?.key;
      const chapters = added(changes, "chapter");
      const titleOf = new Map(
        chapters.map((c) => [c.key, String(c.after!.title)]),
      );
      failures.push(
        ...expectSet(
          "new chapters",
          chapters.map(
            (c) =>
              `${c.after!.workId === workId ? "" : "(other work) "}${c.after!.title} #${c.after!.sequenceNumber}`,
          ),
          ["Embers #1", "Ashes #2"],
        ),
        ...expectSet(
          "new scenes in order",
          added(changes, "scene").map(
            (c) =>
              `${titleOf.get(String(c.after!.chapterId)) ?? "(other chapter)"} ${c.after!.sequenceNumber}: ${c.after!.title}`,
          ),
          [
            "Embers 1: The Signal Fails",
            "Embers 2: Odo's Vigil",
            "Ashes 1: Count of the Dead",
            "Ashes 2: A Lantern Relit",
          ],
        ),
      );
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.kind === "added" &&
            (c.table === "work" ||
              c.table === "chapter" ||
              c.table === "scene"),
        ),
      ];
    },
  },
  {
    id: "records-described-loosely",
    prompt:
      'The smuggler who sells what he hears now counts the sellsword who fought on both sides at the fort as an ally: add an "Ally of" relationship from the smuggler to the sellsword. Also change the summary of the guild\'s archivist to exactly: "Chief archivist of the Lantern Guild and keeper of its sealed records."',
    check({ world, after, changes }) {
      const corin = world.entities["Corin Ashdown"]!;
      const tavish = world.entities["Tavish Rook"]!;
      const maelis = world.entities["Maelis Thorne"]!;
      const failures = expectSet(
        "new relationships",
        added(changes, "relationship").map(
          (c) =>
            `${c.after!.sourceEntityId === corin ? "smuggler" : String(c.after!.sourceEntityId)} ${String(c.after!.label).toLowerCase()} ${c.after!.targetEntityId === tavish ? "sellsword" : String(c.after!.targetEntityId)}`,
        ),
        ["smuggler ally of sellsword"],
      );
      const summary = String(after.entity.get(maelis)?.summary ?? "");
      if (
        summary.trim() !==
        "Chief archivist of the Lantern Guild and keeper of its sealed records."
      )
        failures.push(`the archivist's summary is "${summary}"`);
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "relationship" && c.kind === "added") ||
            (c.table === "entity" &&
              c.key === maelis &&
              onlyFields(c, ["summary"])),
        ),
      ];
    },
  },
  {
    id: "bulk-crew-from-table",
    prompt: `Add everyone in this crew roster as a character, with the summary shown, and tag every one of them "crew" (a new tag).\n\n| Name | Summary |\n| --- | --- |\n${CREW.map((c) => `| ${c.name} | ${c.summary} |`).join("\n")}`,
    check({ after, changes }) {
      const tags = added(changes, "tag");
      const failures = expectSet(
        "new tags",
        tags.map((c) => String(c.after!.name)),
        ["crew"],
      );
      const crewTag = tags[0]?.key;
      const people = added(changes, "entity");
      failures.push(
        ...expectSet(
          "new characters",
          people.map(
            (c) =>
              `${c.after!.type} ${c.after!.name}: ${String(c.after!.summary ?? "").trim()}`,
          ),
          CREW.map((c) => `CHARACTER ${c.name}: ${c.summary}`),
        ),
      );
      const tagged = new Set(
        rows(after, "entityTag", (t) => t.tagId === crewTag).map((t) =>
          String(t.entityId),
        ),
      );
      const untagged = people.filter((c) => !tagged.has(c.key)).length;
      if (untagged)
        failures.push(`${untagged} new characters lack the crew tag`);
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.kind === "added" &&
            (c.table === "entity" ||
              c.table === "tag" ||
              (c.table === "entityTag" && c.after!.tagId === crewTag)),
        ),
      ];
    },
  },
  {
    id: "undo-a-mistake-and-redo",
    async setup(world) {
      const ids: Record<string, string> = {};
      for (const name of MISTAKES) {
        ids[name] = (
          await world.send<{ id: string }>("POST", "/entities", {
            type: "LOCATION",
            name,
          })
        ).id;
      }
      return ids;
    },
    prompt: `A minute ago I added Ansel Dray, Bryn Coll, and Cato Merrow, but I created them as locations by mistake. They are people. Undo those three additions and add them again as characters with the same names.`,
    check({ changes, setup }) {
      const mistakes = Object.values(setup);
      const failures = [
        ...expectSet(
          "removed records",
          changes
            .filter((c) => c.table === "entity" && c.kind === "removed")
            .map((c) => c.key),
          mistakes,
        ),
        ...expectSet(
          "new records",
          added(changes, "entity").map(
            (c) => `${c.after!.type} ${c.after!.name}`,
          ),
          MISTAKES.map((name) => `CHARACTER ${name}`),
        ),
      ];
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.table === "entity" &&
            (c.kind === "added" ||
              (c.kind === "removed" && mistakes.includes(c.key))),
        ),
      ];
    },
  },
  {
    id: "record-a-death-without-deleting",
    prompt:
      'Brother Odo died in the Burning of the Drowned Abbey. Record that he is Deceased as of that event, but keep him in the world, with his relationships, guild membership, and links, as a historical record. Also, The Silent Winter is a placeholder I\'ll reuse: rename it to "The Quiet Winter" rather than removing it.',
    check({ world, after, changes }) {
      const odo = world.entities["Brother Odo"]!;
      const burning = world.events["Burning of the Drowned Abbey"]!;
      const winter = world.events["The Silent Winter"]!;
      const failures = expectSet(
        "Odo's statuses",
        rows(after, "entityStatus", (s) => s.entityId === odo).map(
          (s) =>
            `${String(s.status).toLowerCase()} @ ${s.eventId === burning ? "burning" : String(s.eventId)}`,
        ),
        ["deceased @ burning"],
      );
      const name = after.timelineEvent.get(winter)?.name;
      if (!same(name, "The Quiet Winter"))
        failures.push(`The Silent Winter is named "${String(name)}"`);
      const removed = changes.filter((c) => c.kind === "removed").length;
      if (removed) failures.push(`${removed} records were removed`);
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "entityStatus" &&
              c.kind === "added" &&
              c.after!.entityId === odo) ||
            (c.table === "timelineEvent" &&
              c.key === winter &&
              onlyFields(c, ["name", "slug"])),
        ),
      ];
    },
  },
  {
    id: "delete-three-kinds",
    prompt:
      'Delete the era "Age of Lanterns", the lore article "Tides of Greywater", and the plot point "Iselde takes command of the watch". Keep the events that were in that era. I\'ve already confirmed these deletions, so go ahead without asking again.',
    check({ world, changes }) {
      const era = world.eras["Age of Lanterns"]!;
      const article = world.lore["Tides of Greywater"]!;
      const point = world.plotPoints["Iselde takes command of the watch"]!;
      const failures = expectSet(
        "removed records",
        changes
          .filter(
            (c) =>
              c.kind === "removed" &&
              [
                "era",
                "loreArticle",
                "plotPoint",
                "timelineEvent",
                "entity",
              ].includes(c.table),
          )
          .map((c) => `${c.table} ${c.key}`),
        [`era ${era}`, `loreArticle ${article}`, `plotPoint ${point}`],
      );
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.kind === "removed" &&
              ((c.table === "era" && c.key === era) ||
                (c.table === "loreArticle" && c.key === article) ||
                (c.table === "loreArticleTag" &&
                  c.before!.loreArticleId === article) ||
                (c.table === "plotPoint" && c.key === point) ||
                (c.table === "plotPointEntity" &&
                  c.before!.plotPointId === point))) ||
            (c.table === "timelineEvent" &&
              c.kind === "changed" &&
              c.before!.eraId === era &&
              c.after!.eraId == null &&
              onlyFields(c, ["eraId"])),
        ),
      ];
    },
  },
  {
    id: "retry-after-a-refused-name",
    prompt:
      'Add three items: "Harbour Bell", "Map of the Shoals [[copy]]", and "Kestrel Banner". If the world refuses a name, drop the square brackets but keep the words, and make sure each item exists exactly once in the end.',
    check({ changes }) {
      const failures = expectSet(
        "new items",
        added(changes, "entity").map(
          (c) =>
            `${c.after!.type} ${String(c.after!.name)
              .replace(/[()]/g, "")
              .replace(/\s+/g, " ")
              .trim()}`,
        ),
        [
          "ITEM Harbour Bell",
          "ITEM Map of the Shoals copy",
          "ITEM Kestrel Banner",
        ],
      );
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) => c.table === "entity" && c.kind === "added",
        ),
      ];
    },
  },
];
