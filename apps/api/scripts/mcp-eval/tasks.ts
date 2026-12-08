/**
 * The evaluation tasks. Each prompt reads like a request an author would make
 * of an assistant connected to their world, and each check compares the
 * database after the run with the seeded world: the requested changes must be
 * present, and every other difference fails the run.
 */
import {
  Change,
  Row,
  Snapshot,
  SnapshotTable,
  changedFields,
  describeChange,
} from "./snapshot";
import { sameLabel } from "@loreum/references";
import { CHARTER_CONTENT_FIXED, SeededWorld } from "./world";

export interface CheckContext {
  world: SeededWorld;
  after: Snapshot;
  changes: Change[];
  /** Ids of the records the task's setup made, by name. */
  setup: Record<string, string>;
}

export interface Task {
  id: string;
  prompt: string;
  /**
   * Changes made through the REST API after seeding and before the agent
   * runs, such as a mistake the prompt asks the agent to undo. They are part
   * of the "before" snapshot. Returns the made records' ids by name.
   */
  setup?(world: SeededWorld): Promise<Record<string, string>>;
  /** Returns the reasons the run failed; empty means it passed. */
  check(ctx: CheckContext): string[];
}

export const same = (a: unknown, b: string) =>
  typeof a === "string" && a.trim().toLowerCase() === b.toLowerCase();

export const added = (changes: Change[], table: SnapshotTable) =>
  changes.filter((c) => c.table === table && c.kind === "added");

/** Rows of a table in the final snapshot that match a filter. */
export const rows = (
  after: Snapshot,
  table: SnapshotTable,
  where: (row: Row) => boolean,
): (Row & { key: string })[] =>
  [...after[table].entries()]
    .filter(([, row]) => where(row))
    .map(([key, row]) => ({ ...row, key }));

/** A failure for every change the task did not ask for. */
export function unexpected(
  changes: Change[],
  allowed: (change: Change) => boolean,
): string[] {
  return changes
    .filter((c) => !allowed(c))
    .map((c) => `unexpected change: ${describeChange(c)}`);
}

export const onlyFields = (change: Change, fields: string[]) =>
  change.kind === "changed" &&
  changedFields(change).every((f) => fields.includes(f));

export function expectSet(label: string, actual: string[], expected: string[]) {
  const a = [...actual].sort();
  const e = [...expected].sort();
  return JSON.stringify(a) === JSON.stringify(e)
    ? []
    : [`${label}: expected [${e.join(", ")}], got [${a.join(", ")}]`];
}

/** Appended to every prompt: the agent runs headless and cannot ask. */
export const PROMPT_SUFFIX =
  "\n\nMake the changes directly in my Loreum world. Don't ask me follow-up questions; nobody will answer them.";

export const TASKS: Task[] = [
  {
    id: "add-characters-to-battle",
    prompt:
      "Add three new characters to my world: Wren Halloway, a young signal-runner; Garrick Moss, the garrison's quartermaster; and Ysolde Fenn, a field healer. All three fought at the Battle of Fort Kestrel, so link each of them to that timeline event.",
    check({ world, changes }) {
      const battle = world.events["Battle of Fort Kestrel"]!;
      const newEntities = added(changes, "entity");
      const newIds = newEntities.map((c) => c.key);
      const failures = [
        ...expectSet(
          "new characters",
          newEntities.map((c) => `${c.after!.type} ${c.after!.name}`),
          [
            "CHARACTER Wren Halloway",
            "CHARACTER Garrick Moss",
            "CHARACTER Ysolde Fenn",
          ],
        ),
        // Each role from the prompt is recorded somewhere on the character.
        ...Object.entries({
          "Wren Halloway": "signal-runner",
          "Garrick Moss": "quartermaster",
          "Ysolde Fenn": "healer",
        }).flatMap(([name, role]) => {
          const row = newEntities.find((c) => same(c.after!.name, name))?.after;
          if (!row) return [];
          const text = Object.values(row)
            .filter((v): v is string => typeof v === "string")
            .join(" ")
            .toLowerCase();
          return text.includes(role)
            ? []
            : [`${name}'s ${role} role is not recorded`];
        }),
        ...expectSet(
          "entities newly linked to the battle",
          added(changes, "timelineEventEntity")
            .filter((c) => c.after!.eventId === battle)
            .map((c) => String(c.after!.entityId)),
          newIds,
        ),
      ];
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "entity" && c.kind === "added") ||
            (c.table === "timelineEventEntity" &&
              c.kind === "added" &&
              c.after!.eventId === battle),
        ),
      ];
    },
  },
  {
    id: "rename-with-other-name",
    prompt:
      "Corin Ashdown has taken a new name: he now goes by Corin Vale. Rename him to Corin Vale, and keep Corin Ashdown as one of his other names.",
    check({ world, after, changes }) {
      const corin = world.entities["Corin Ashdown"]!;
      const failures: string[] = [];
      const row = after.entity.get(corin);
      if (!same(row?.name, "Corin Vale")) {
        failures.push(`Corin's name is "${String(row?.name)}"`);
      }
      failures.push(
        ...expectSet(
          "Corin's other names",
          rows(after, "entityName", (n) => n.entityId === corin).map((n) =>
            String(n.name),
          ),
          ["Corin Ashdown"],
        ),
      );
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "entity" &&
              c.key === corin &&
              onlyFields(c, ["name", "slug"])) ||
            (c.table === "entityName" &&
              c.kind === "added" &&
              c.after!.entityId === corin),
        ),
      ];
    },
  },
  {
    id: "birth-death-statuses",
    prompt:
      'Add birth and death events for two characters. Brother Odo was born in 958 and died in 1040; Maelis Thorne was born in 975 and died in 1052. Name the events "Birth of Brother Odo", "Death of Brother Odo", "Birth of Maelis Thorne", and "Death of Maelis Thorne", and link each event to its character. Then record status changes on both characters: Alive at their birth and Deceased at their death.',
    check({ world, after, changes }) {
      const people = {
        "Brother Odo": {
          id: world.entities["Brother Odo"]!,
          born: 958,
          died: 1040,
        },
        "Maelis Thorne": {
          id: world.entities["Maelis Thorne"]!,
          born: 975,
          died: 1052,
        },
      };
      const newEvents = added(changes, "timelineEvent");
      const failures = expectSet(
        "new events",
        newEvents.map((c) => `${c.after!.name} @ ${c.after!.dateValue}`),
        Object.entries(people).flatMap(([name, p]) => [
          `Birth of ${name} @ ${p.born}`,
          `Death of ${name} @ ${p.died}`,
        ]),
      );
      const eventId = (name: string) =>
        newEvents.find((c) => same(c.after!.name, name))?.key;
      for (const [name, person] of Object.entries(people)) {
        const birth = eventId(`Birth of ${name}`);
        const death = eventId(`Death of ${name}`);
        for (const event of [birth, death]) {
          if (!event) continue;
          failures.push(
            ...expectSet(
              `entities linked to ${after.timelineEvent.get(event)!.name}`,
              rows(
                after,
                "timelineEventEntity",
                (l) => l.eventId === event,
              ).map((l) => String(l.entityId)),
              [person.id],
            ),
          );
        }
        failures.push(
          ...expectSet(
            `${name}'s status changes`,
            rows(after, "entityStatus", (s) => s.entityId === person.id).map(
              (s) =>
                `${String(s.status).toLowerCase()} @ ${
                  s.eventId === birth
                    ? "birth"
                    : s.eventId === death
                      ? "death"
                      : String(s.eventId)
                }`,
            ),
            ["alive @ birth", "deceased @ death"],
          ),
        );
      }
      const newEventIds = new Set(newEvents.map((c) => c.key));
      const personIds = new Set(Object.values(people).map((p) => p.id));
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "timelineEvent" && c.kind === "added") ||
            (c.table === "timelineEventEntity" &&
              c.kind === "added" &&
              newEventIds.has(String(c.after!.eventId))) ||
            (c.table === "entityStatus" &&
              c.kind === "added" &&
              personIds.has(String(c.after!.entityId))),
        ),
      ];
    },
  },
  {
    id: "new-era-move-events",
    prompt:
      'Create a new era called "The Bitter Years" running from 1030 to 1050, and move these four events into it: Siege of Greywater, Burning of the Drowned Abbey, Treaty of Ashdown, and Loss of the Tidewatch Compass. Keep their dates as they are.',
    check({ world, changes }) {
      const newEras = added(changes, "era");
      const failures = expectSet(
        "new eras",
        newEras.map(
          (c) => `${c.after!.name} ${c.after!.startDate}-${c.after!.endDate}`,
        ),
        ["The Bitter Years 1030-1050"],
      );
      const eraId = newEras[0]?.key;
      const moved = [
        "Siege of Greywater",
        "Burning of the Drowned Abbey",
        "Treaty of Ashdown",
        "Loss of the Tidewatch Compass",
      ].map((name) => world.events[name]!);
      failures.push(
        ...expectSet(
          "events moved into the new era",
          changes
            .filter(
              (c) =>
                c.table === "timelineEvent" &&
                c.kind === "changed" &&
                c.after!.eraId === eraId,
            )
            .map((c) => c.key),
          moved,
        ),
      );
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "era" && c.kind === "added") ||
            (c.table === "timelineEvent" &&
              moved.includes(c.key) &&
              onlyFields(c, ["eraId"])),
        ),
      ];
    },
  },
  {
    id: "delete-relationships-and-tag",
    prompt:
      'Some cleanup: delete the "Rival" relationship between Iselde Varn and Tavish Rook, delete the relationship between Tavish Rook and Corin Ashdown, and delete the tag "unresolved". I\'ve already confirmed these deletions, so go ahead without asking again.',
    check({ world, changes }) {
      const doomed = [
        world.relationships["Iselde Varn Rival Tavish Rook"]!,
        world.relationships["Tavish Rook Owes a debt to Corin Ashdown"]!,
      ];
      const tag = world.tags["unresolved"]!;
      const failures = [
        ...expectSet(
          "deleted relationships",
          changes
            .filter((c) => c.table === "relationship" && c.kind === "removed")
            .map((c) => c.key),
          doomed,
        ),
        ...expectSet(
          "deleted tags",
          changes
            .filter((c) => c.table === "tag" && c.kind === "removed")
            .map((c) => c.key),
          [tag],
        ),
      ];
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.kind === "removed" &&
            ((c.table === "relationship" && doomed.includes(c.key)) ||
              (c.table === "tag" && c.key === tag) ||
              (c.table === "entityTag" && c.before!.tagId === tag)),
        ),
      ];
    },
  },
  {
    id: "fix-lore-typo",
    prompt:
      'The lore article "The Lantern Guild Charter" misspells "receive" as "recieve". Fix the spelling everywhere in that article without changing anything else.',
    check({ world, after, changes }) {
      const article = world.lore["The Lantern Guild Charter"]!;
      const content = String(after.loreArticle.get(article)?.content ?? "");
      const failures =
        content.trimEnd() === CHARTER_CONTENT_FIXED
          ? []
          : [
              "the charter's content is not the seeded text with the typo fixed",
            ];
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.table === "loreArticle" &&
            c.key === article &&
            onlyFields(c, ["content"]),
        ),
      ];
    },
  },
  {
    id: "add-chapter-and-scenes",
    prompt:
      'In the work "The Ebbing Crown", add a third chapter titled "The Reckoning at Kestrel". Give it two scenes: first "Before the Walls", told from Iselde Varn\'s point of view at Fort Kestrel; then "The Breach", told from Tavish Rook\'s point of view at Fort Kestrel and tied to the Battle of Fort Kestrel timeline event.',
    check({ world, after, changes }) {
      const failures: string[] = [];
      const newChapters = added(changes, "chapter");
      failures.push(
        ...expectSet(
          "new chapters",
          newChapters.map(
            (c) =>
              `${c.after!.workId === world.works["The Ebbing Crown"] ? "" : "(other work) "}${c.after!.title} #${c.after!.sequenceNumber}`,
          ),
          ["The Reckoning at Kestrel #3"],
        ),
      );
      const chapterId = newChapters[0]?.key;
      const newScenes = added(changes, "scene");
      const scenes = newScenes
        .filter((c) => c.after!.chapterId === chapterId)
        .sort(
          (a, b) =>
            Number(a.after!.sequenceNumber) - Number(b.after!.sequenceNumber),
        );
      failures.push(
        ...expectSet(
          "new scenes",
          newScenes.map((c) => String(c.after!.title)),
          ["Before the Walls", "The Breach"],
        ),
      );
      if (
        scenes.map((c) => c.after!.title).join("|") !==
        "Before the Walls|The Breach"
      ) {
        failures.push(
          "the new chapter's scenes are not Before the Walls, then The Breach",
        );
      }
      const fort = world.entities["Fort Kestrel"]!;
      const iselde = world.entities["Iselde Varn"]!;
      const tavish = world.entities["Tavish Rook"]!;
      // Scenes record their point-of-view character as a scene character.
      const cast = (sceneId: string) =>
        rows(after, "sceneCharacter", (s) => s.sceneId === sceneId).map(
          (s) => `${String(s.entityId)}${s.isPov ? " (POV)" : ""}`,
        );
      const before = scenes.find((c) =>
        same(c.after!.title, "Before the Walls"),
      );
      const breach = scenes.find((c) => same(c.after!.title, "The Breach"));
      if (before) {
        if (before.after!.locationId !== fort)
          failures.push("Before the Walls is not at Fort Kestrel");
        failures.push(
          ...expectSet("characters in Before the Walls", cast(before.key), [
            `${iselde} (POV)`,
          ]),
        );
      }
      if (breach) {
        if (breach.after!.locationId !== fort)
          failures.push("The Breach is not at Fort Kestrel");
        if (
          breach.after!.timelineEventId !==
          world.events["Battle of Fort Kestrel"]
        )
          failures.push("The Breach is not tied to the Battle of Fort Kestrel");
        failures.push(
          ...expectSet("characters in The Breach", cast(breach.key), [
            `${tavish} (POV)`,
          ]),
        );
      }
      const newSceneIds = new Set(newScenes.map((c) => c.key));
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.kind === "added" &&
            (c.table === "chapter" ||
              c.table === "scene" ||
              (c.table === "sceneCharacter" &&
                newSceneIds.has(String(c.after!.sceneId)))),
        ),
      ];
    },
  },
  {
    id: "add-plot-points",
    prompt:
      'Add two plot points to the end of the plotline "Iselde\'s Reckoning", in this order: "Iselde learns of the Guild\'s betrayal", then "Iselde confronts Maelis", which involves Iselde Varn and Maelis Thorne.',
    check({ world, after, changes }) {
      const plotline = world.plotlines["Iselde's Reckoning"]!;
      const failures = [];
      const order = rows(after, "plotPoint", (p) => p.plotlineId === plotline)
        .sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber))
        .map((p) => String(p.title));
      const expected = [
        "Iselde survives Fort Kestrel",
        "Iselde takes command of the watch",
        "Iselde learns of the Guild's betrayal",
        "Iselde confronts Maelis",
      ];
      if (order.join("|") !== expected.join("|")) {
        failures.push(`plot point order is [${order.join(", ")}]`);
      }
      const newPoints = added(changes, "plotPoint");
      if (newPoints.length !== 2) {
        failures.push(`${newPoints.length} plot points were added, not 2`);
      }
      const confront = newPoints.find((c) =>
        same(c.after!.title, "Iselde confronts Maelis"),
      );
      if (confront) {
        failures.push(
          ...expectSet(
            "entities in Iselde confronts Maelis",
            rows(
              after,
              "plotPointEntity",
              (e) => e.plotPointId === confront.key,
            ).map((e) => String(e.entityId)),
            [world.entities["Iselde Varn"]!, world.entities["Maelis Thorne"]!],
          ),
        );
      }
      const newIds = new Set(newPoints.map((c) => c.key));
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "plotPoint" &&
              (c.kind === "added" || onlyFields(c, ["sequenceNumber"]))) ||
            (c.table === "plotPointEntity" &&
              c.kind === "added" &&
              newIds.has(String(c.after!.plotPointId))),
        ),
      ];
    },
  },
  {
    id: "tag-characters",
    prompt:
      'Create a tag called "veterans" and put it on Iselde Varn, Corin Ashdown, and Tavish Rook. Also take the "main-cast" tag off Tavish Rook, but leave it on everyone else.',
    check({ world, after, changes }) {
      const tagName = (id: unknown) =>
        String(after.tag.get(String(id))?.name ?? id);
      const tagsOf = (name: string) =>
        rows(
          after,
          "entityTag",
          (t) => t.entityId === world.entities[name],
        ).map((t) => tagName(t.tagId));
      const newTags = added(changes, "tag");
      const failures = [
        ...expectSet(
          "new tags",
          newTags.map((c) => String(c.after!.name)),
          ["veterans"],
        ),
        ...expectSet("Iselde's tags", tagsOf("Iselde Varn"), [
          "main-cast",
          "veterans",
        ]),
        ...expectSet("Corin's tags", tagsOf("Corin Ashdown"), [
          "main-cast",
          "veterans",
        ]),
        ...expectSet("Tavish's tags", tagsOf("Tavish Rook"), [
          "unresolved",
          "veterans",
        ]),
      ];
      const veterans = newTags[0]?.key;
      const tavishMainCast = `${world.entities["Tavish Rook"]}:${world.tags["main-cast"]}`;
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "tag" && c.kind === "added") ||
            (c.table === "entityTag" &&
              c.kind === "added" &&
              c.after!.tagId === veterans) ||
            (c.table === "entityTag" &&
              c.kind === "removed" &&
              c.key === tavishMainCast),
        ),
      ];
    },
  },
  {
    id: "org-membership",
    prompt:
      'Update the Lantern Guild\'s membership: add Iselde Varn as "Captain of the Watch" and Corin Ashdown as "Informant", and remove Brother Odo from the guild. I\'ve already confirmed removing him.',
    check({ world, after, changes }) {
      const guild = world.entities["Lantern Guild"]!;
      const nameOf = (id: unknown) =>
        String(after.entity.get(String(id))?.name);
      const failures = expectSet(
        "Lantern Guild members",
        rows(
          after,
          "relationship",
          (r) => r.kind === "membership" && r.targetEntityId === guild,
        ).map((r) => `${nameOf(r.sourceEntityId)} (${String(r.label)})`),
        [
          "Maelis Thorne (Archivist)",
          "Iselde Varn (Captain of the Watch)",
          "Corin Ashdown (Informant)",
        ],
      );
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            c.table === "relationship" &&
            (c.after ?? c.before)!.kind === "membership" &&
            (c.after ?? c.before)!.targetEntityId === guild,
        ),
      ];
    },
  },
  {
    id: "update-regions-and-significance",
    prompt:
      'Set the region of Greywater, Fort Kestrel, and the Drowned Abbey to "The Saltmarch Coast". Also mark the Siege of Greywater and the Battle of Fort Kestrel as critical events.',
    check({ world, after, changes }) {
      const places = ["Greywater", "Fort Kestrel", "The Drowned Abbey"].map(
        (n) => world.entities[n]!,
      );
      const events = ["Siege of Greywater", "Battle of Fort Kestrel"].map(
        (n) => world.events[n]!,
      );
      const failures: string[] = [];
      for (const id of places) {
        const row = after.entity.get(id)!;
        if (row.region !== "The Saltmarch Coast")
          failures.push(`${row.name}'s region is "${String(row.region)}"`);
      }
      for (const id of events) {
        const row = after.timelineEvent.get(id)!;
        if (row.significance !== "critical")
          failures.push(
            `${row.name}'s significance is ${String(row.significance)}`,
          );
      }
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) =>
            (c.table === "entity" &&
              places.includes(c.key) &&
              onlyFields(c, ["region"])) ||
            (c.table === "timelineEvent" &&
              events.includes(c.key) &&
              onlyFields(c, ["significance"])),
        ),
      ];
    },
  },
  {
    id: "add-relationships",
    prompt:
      'Record three relationships: Maelis Thorne is the "Keeper" of the Tidewatch Compass; Corin Ashdown and Tavish Rook are "Old shipmates", which goes both ways; and Brother Odo "Serves" the Lantern Guild.',
    check({ world, changes }) {
      const e = world.entities;
      const nameOf: Record<string, string> = Object.fromEntries(
        Object.entries(e).map(([name, id]) => [id, name]),
      );
      const newRels = added(changes, "relationship").map((c) => c.after!);
      const describe = (r: Row) =>
        `${nameOf[String(r.sourceEntityId)] ?? r.sourceEntityId} -${String(r.label).toLowerCase()}${typeof r.targetLabel === "string" && sameLabel(String(r.label), r.targetLabel) ? "-both" : ""}-> ${nameOf[String(r.targetEntityId)] ?? r.targetEntityId}`;
      const actual = newRels.map(describe);
      const keeperAndServes = [
        "Maelis Thorne -keeper-> Tidewatch Compass",
        "Brother Odo -serves-> Lantern Guild",
      ];
      // "Both ways" may be one relationship whose two labels match, or a pair.
      const shipmateForms = [
        ["Corin Ashdown -old shipmates-both-> Tavish Rook"],
        ["Tavish Rook -old shipmates-both-> Corin Ashdown"],
        [
          "Corin Ashdown -old shipmates-> Tavish Rook",
          "Tavish Rook -old shipmates-> Corin Ashdown",
        ],
      ];
      const matches = shipmateForms.some(
        (form) =>
          expectSet("", actual, [...keeperAndServes, ...form]).length === 0,
      );
      const failures = matches
        ? []
        : [`new relationships are [${actual.sort().join("; ")}]`];
      return [
        ...failures,
        ...unexpected(
          changes,
          (c) => c.table === "relationship" && c.kind === "added",
        ),
      ];
    },
  },
];
