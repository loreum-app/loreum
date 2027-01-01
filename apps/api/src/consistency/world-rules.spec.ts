import { describe, expect, it } from "vitest";
import {
  checkWorld,
  type CheckedEntity,
  type CheckedEvent,
  type CheckedRelationship,
  type CheckedWorld,
} from "./world-rules";
import type { EventDates } from "../timeline/era-calendar";
import { TEST_CALENDAR } from "../test/invented-calendar";

/* Custom calendars write whole years here, and standard ones ISO dates. */

const NO_LABELS = {
  prefix: null,
  suffix: null,
  beforeZeroPrefix: null,
  beforeZeroSuffix: null,
  zeroSide: "after" as const,
};

function dates(from: number | string, to?: number | string): EventDates {
  const written = { dateWritten: null, endDateWritten: null };
  return typeof from === "number"
    ? {
        date: String(from),
        dateValue: from,
        endDate: to === undefined ? null : String(to),
        endDateValue: to === undefined ? null : Number(to),
        ...written,
      }
    : {
        date: from,
        dateValue: null,
        endDate: to === undefined ? null : String(to),
        endDateValue: null,
        ...written,
      };
}

function event(
  id: string,
  when: ReturnType<typeof dates>,
  more: Partial<CheckedEvent> = {},
): CheckedEvent {
  return {
    id,
    name: id,
    ...when,
    eraId: null,
    locationId: null,
    travelledFromId: null,
    entities: [],
    ...more,
  };
}

const attends = (entityId: string, role: string | null = null) => ({
  entityId,
  role,
});

function person(
  id: string,
  changes: { status: string; at: CheckedEvent | null; secret?: boolean }[] = [],
  more: Partial<CheckedEntity> = {},
): CheckedEntity {
  return {
    id,
    name: id,
    type: "CHARACTER",
    itemTypeId: null,
    kind: null,
    species: null,
    age: null,
    region: null,
    names: [],
    statuses: changes.map(({ status, at, secret = false }, position) => ({
      status,
      position,
      secret,
      date: null,
      dateValue: null,
      dateWritten: null,
      event: at,
    })),
    ...more,
  };
}

function relation(
  id: string,
  sourceEntityId: string,
  label: string,
  targetEntityId: string,
  more: Partial<CheckedRelationship> = {},
): CheckedRelationship {
  const open = { event: null, date: null, dateValue: null, dateWritten: null };
  return {
    id,
    sourceEntityId,
    targetEntityId,
    label,
    targetLabel: null,
    family: null,
    start: open,
    end: open,
    ...more,
  };
}

function world(parts: Partial<CheckedWorld>): CheckedWorld {
  return {
    calendar: { mode: "custom", labels: NO_LABELS, months: null },
    isEnglish: true,
    entities: [],
    events: [],
    eras: [],
    scenes: [],
    relationships: [],
    lore: [],
    pinnedPlaces: [],
    ...parts,
  };
}

/** The kind, certainty, and records of each problem found. */
function found(parts: Partial<CheckedWorld>) {
  return checkWorld(world(parts)).map(
    ({ kind, likely, records }) =>
      `${likely ? "likely" : "possible"} ${kind}: ${records.map((r) => r.id).join(", ")}`,
  );
}

describe("Taking part before birth or after death", () => {
  const birth = event("birth", dates(1200));
  const death = event("death", dates(1230));
  const vela = person("vela", [
    { status: "Born", at: birth },
    { status: "Deceased", at: death },
  ]);

  it("reports events and scenes outside a character's life", () => {
    const early = event("early", dates(1190), { entities: [attends("vela")] });
    const late = event("late", dates(1240), { entities: [attends("vela")] });
    const epilogue = event("epilogue", dates(1250));

    expect(
      checkWorld(
        world({
          entities: [vela],
          events: [birth, death, early, late, epilogue],
          scenes: [
            {
              id: "scene",
              title: "The feast",
              locationId: null,
              eventId: "epilogue",
              cast: [attends("vela")],
            },
          ],
        }),
      ).map(({ message }) => message),
    ).toEqual([
      "vela takes part in “early” (1190), before “birth” (1200).",
      "vela takes part in “late” (1240), after “death” (1230).",
      "vela is in the scene “The feast” (1250), after “death” (1230).",
    ]);
  });

  it("reports a scene's cast only when the event doesn't already name them", () => {
    const late = event("late", dates(1240), { entities: [attends("vela")] });
    const scene = {
      id: "scene",
      title: "The feast",
      locationId: null,
      eventId: "late",
      cast: [attends("vela")],
    };

    expect(
      found({ entities: [vela], events: [late], scenes: [scene] }),
    ).toEqual(["likely after-death: vela, late"]);
  });

  it("accepts a life that starts and ends in one year, in either order", () => {
    const sameYear = event("same year", dates(1200));
    const orrin = person("orrin", [
      { status: "Deceased", at: sameYear },
      { status: "Born", at: birth },
    ]);

    expect(found({ entities: [orrin], events: [birth, sameYear] })).toEqual([]);
  });

  it("accepts the years of the birth and the death themselves", () => {
    const events = [1200, 1200.5, 1230, 1230.5].map((year) =>
      event(`at ${year}`, dates(year), { entities: [attends("vela")] }),
    );

    expect(found({ entities: [vela], events })).toEqual([]);
  });

  it("accepts an event that began before the birth or ended after the death", () => {
    const war = event("war", dates(1190, 1260), {
      entities: [attends("vela")],
    });

    expect(found({ entities: [vela], events: [war] })).toEqual([]);
  });

  it("counts a death during a long event from the end of that event", () => {
    const siege = event("siege", dates(1220, 1230));
    const duel = event("duel", dates(1225), { entities: [attends("kael")] });
    const kael = person("kael", [{ status: "Deceased", at: siege }]);

    expect(found({ entities: [kael], events: [siege, duel] })).toEqual([]);
  });

  it("reads 1 January as a year when nothing more precise is known", () => {
    const calendar = {
      mode: "standard" as const,
      labels: NO_LABELS,
      months: null,
    };
    const end = event("end", dates("1900-01-01"));
    const summer = event("summer", dates("1900-06-12"), {
      entities: [attends("vela")],
    });
    const next = event("next", dates("1901-06-12"), {
      entities: [attends("vela")],
    });
    const gone = person("vela", [{ status: "Died", at: end }]);

    expect(
      found({ calendar, entities: [gone], events: [end, summer, next] }),
    ).toEqual(["likely after-death: vela, next"]);
  });

  it("accepts appearances after a return, and reports those before it", () => {
    const back = event("back", dates(1240));
    const returned = person("vela", [
      { status: "Deceased", at: death },
      { status: "Alive", at: back, secret: true },
    ]);
    const between = event("between", dates(1235), {
      entities: [attends("vela")],
    });
    const after = event("after", dates(1250), { entities: [attends("vela")] });

    expect(
      found({ entities: [returned], events: [death, back, between, after] }),
    ).toEqual(["likely after-death: vela, between"]);
  });

  it("accepts a return in the year of the death", () => {
    const back = event("back", dates(1230));
    const after = event("after", dates(1250), { entities: [attends("vela")] });
    const returned = person("vela", [
      { status: "Born", at: birth },
      { status: "Deceased", at: death },
      { status: "Alive", at: back },
    ]);

    expect(found({ entities: [returned], events: [death, after] })).toEqual([]);
  });

  it("says nothing about a life with an unknown date", () => {
    const sometime = event("sometime", {
      ...dates("long ago"),
      dateValue: null,
      dateWritten: null,
    });
    const early = event("early", dates(1190), { entities: [attends("vela")] });
    const late = event("late", dates(1240), { entities: [attends("vela")] });

    expect(
      found({
        entities: [
          person("vela", [
            { status: "Born", at: birth },
            { status: "Deceased", at: death },
            { status: "Alive", at: sometime },
          ]),
        ],
        events: [early, late, sometime],
      }),
    ).toEqual([]);
  });

  it.each([
    ["the event is a funeral", "Funeral of vela", null, {}],
    ["the role says they are only remembered", "Feast", "Remembered", {}],
    ["the character is a ghost", "Feast", null, { species: "Ghost" }],
    ["the world's kind is undead", "Feast", null, { kind: "Undead" }],
  ])("accepts an appearance after death when %s", (_, name, role, more) => {
    const late = event("late", dates(1240), {
      name,
      entities: [attends("vela", role)],
    });

    expect(
      found({
        entities: [person("vela", [{ status: "Dead", at: death }], more)],
        events: [death, late],
      }),
    ).toEqual([]);
  });

  it("is less sure when the status only says someone is alive, or is secret", () => {
    const early = event("early", dates(1190), {
      entities: [attends("vela"), attends("spy")],
    });
    const late = event("late", dates(1240), { entities: [attends("spy")] });

    expect(
      found({
        entities: [
          person("vela", [{ status: "Alive", at: birth }]),
          person("spy", [{ status: "Deceased", at: death, secret: true }]),
        ],
        events: [birth, death, early, late],
      }),
    ).toEqual([
      "possible before-birth: vela, early",
      "possible after-death: spy, late",
    ]);
  });

  it("is less sure of a world that may not be in English", () => {
    const late = event("late", dates(1240), {
      name: "Begräbnis",
      entities: [attends("vela")],
    });

    expect(
      found({ isEnglish: false, entities: [vela], events: [late] }),
    ).toEqual(["possible after-death: vela, late"]);
  });

  it("leaves out places and things, whose remains can be visited", () => {
    const late = event("late", dates(1240), {
      locationId: "tower",
      entities: [attends("tower"), attends("sword")],
    });

    expect(
      found({
        entities: [
          person("tower", [{ status: "Destroyed", at: death }], {
            type: "LOCATION",
          }),
          person("sword", [{ status: "Destroyed", at: death }], {
            type: "ITEM",
          }),
        ],
        events: [death, late],
      }),
    ).toEqual([]);
  });

  it("reports a birth after the only death", () => {
    expect(
      found({
        entities: [
          person("vela", [
            { status: "Died", at: birth },
            { status: "Born", at: death },
          ]),
        ],
        events: [birth, death],
      }),
    ).toEqual(["likely ends-before-start: vela"]);
  });
});

describe("Dates in the wrong order", () => {
  it("reports events, eras, names, and relationships that end before they start", () => {
    const end = { event: null, date: null, dateValue: 1200, dateWritten: null };
    const start = {
      event: null,
      date: null,
      dateValue: 1210,
      dateWritten: null,
    };

    expect(
      found({
        entities: [
          person("vela", [], {
            names: [{ name: "The Heron", start, end }],
          }),
          person("kael"),
        ],
        events: [event("feast", dates(1210, 1200))],
        eras: [
          {
            id: "era",
            name: "Tides",
            startDate: 1300,
            startWritten: null,
            endDate: 1200,
            endWritten: null,
          },
        ],
        relationships: [
          relation("r", "vela", "Rival of", "kael", { start, end }),
        ],
      }),
    ).toEqual([
      "likely ends-before-start: feast",
      "likely ends-before-start: ",
      "likely ends-before-start: vela",
      "likely ends-before-start: vela, kael",
    ]);
  });

  it("accepts an event that ends when it starts", () => {
    expect(found({ events: [event("feast", dates(1210, 1210))] })).toEqual([]);
  });

  it("reports an event entirely outside its era", () => {
    const eras = [
      {
        id: "era",
        name: "Tides",
        startDate: 1200,
        startWritten: null,
        endDate: 1300,
        endWritten: null,
      },
    ];
    const at = (id: string, from: number, to?: number) =>
      event(id, dates(from, to), { eraId: "era" });

    expect(
      found({
        eras,
        events: [
          at("before", 1150),
          at("across", 1190, 1210),
          at("last year", 1300.5),
          at("after", 1302),
        ],
      }),
    ).toEqual(["likely outside-era: before", "likely outside-era: after"]);
  });
});

describe("Ages", () => {
  const birth = event("birth", dates(1200));
  const life = (age: string, died = 1230) =>
    person(
      "vela",
      [
        { status: "Born", at: birth },
        { status: "Deceased", at: event("death", dates(died)) },
      ],
      { age },
    );

  it("reports an age nobody could reach before their death", () => {
    expect(checkWorld(world({ entities: [life("45 years")] }))).toMatchObject([
      {
        kind: "age",
        likely: true,
        message:
          "vela is given the age 45, but lived for 30 years, from “birth” (1200) to “death” (1230).",
      },
    ]);
  });

  it.each(["30", "31", "12", "about 45", "ancient", "45 winters"])(
    "accepts the age %s",
    (age) => {
      expect(found({ entities: [life(age)] })).toEqual([]);
    },
  );

  it("reports a parent born after their child", () => {
    const later = event("later", dates(1220));
    const vela = person("vela", [{ status: "Born", at: birth }]);
    const kael = person("kael", [{ status: "Born", at: later }]);

    expect(
      found({
        entities: [vela, kael],
        relationships: [
          relation("r1", "kael", "Mother of", "vela"),
          relation("r2", "kael", "son of", "vela"),
        ],
      }),
    ).toEqual([
      "likely age: kael, vela",
      // The two labels also disagree with each other.
      "likely relationships: kael, vela",
    ]);
  });

  it("reads a parent from the meaning an author chose for their own label", () => {
    const later = event("later", dates(1220));
    const entities = [
      person("vela", [{ status: "Born", at: birth }]),
      person("kael", [{ status: "Born", at: later }]),
    ];
    const bore = (family: CheckedRelationship["family"]) =>
      found({
        entities,
        relationships: [relation("r", "kael", "Bore", "vela", { family })],
      });

    expect(bore("parent")).toEqual(["likely age: kael, vela"]);
    expect(bore("child")).toEqual([]);
    expect(bore(null)).toEqual([]);
  });

  it("accepts a younger father whom the author marked as no family", () => {
    const later = event("later", dates(1220));

    expect(
      found({
        entities: [
          person("vela", [{ status: "Born", at: birth }]),
          person("kael", [{ status: "Born", at: later }]),
        ],
        relationships: [
          relation("r", "kael", "Father of", "vela", { family: "none" }),
        ],
      }),
    ).toEqual([]);
  });

  it("accepts a parent and child whose births share a year without a day", () => {
    const summer = event("summer", dates(1200.5));

    expect(
      found({
        entities: [
          person("vela", [{ status: "Born", at: birth }]),
          person("kael", [{ status: "Born", at: summer }]),
        ],
        relationships: [relation("r", "kael", "Mother of", "vela")],
      }),
    ).toEqual([]);
  });
});

describe("Being in two places at once", () => {
  const places = ["harbor", "tower"].map((id) =>
    person(id, [], { type: "LOCATION" }),
  );
  const journey = (id: string, to: string, from: number, until: number) =>
    event(id, dates(from, until), {
      travelledFromId: "harbor",
      locationId: to,
      entities: [attends("vela")],
    });

  it("reports journeys that overlap", () => {
    expect(
      found({
        entities: [person("vela"), ...places],
        events: [
          journey("north", "tower", 1200, 1210),
          journey("south", "island", 1205, 1212),
        ],
      }),
    ).toEqual(["likely two-places: vela, north, south"]);
  });

  it("is less sure of a journey during another, which can be a stage of it", () => {
    expect(
      found({
        entities: [person("vela"), ...places],
        events: [
          journey("north", "tower", 1200, 1210),
          journey("south", "island", 1205, 1207),
        ],
      }),
    ).toEqual(["possible two-places: vela, north, south"]);
  });

  it("accepts a journey that starts in the year another ends", () => {
    expect(
      found({
        entities: [person("vela"), ...places],
        events: [
          journey("north", "tower", 1200, 1205),
          journey("south", "island", 1205, 1207),
        ],
      }),
    ).toEqual([]);
    // The second one can have begun on any day of its year.
    expect(
      found({
        entities: [person("vela"), ...places],
        events: [
          journey("north", "tower", 1200, 1205.5),
          journey("south", "island", 1205, 1207),
        ],
      }),
    ).toEqual([]);
  });

  const calendar = {
    mode: "standard" as const,
    labels: NO_LABELS,
    months: null,
  };
  const at = (id: string, date: string, locationId: string) =>
    event(id, dates(date), { locationId, entities: [attends("vela")] });

  it("reports two events on one day in different places", () => {
    expect(
      found({
        calendar,
        entities: [person("vela"), ...places],
        events: [
          at("duel", "1200-05-02", "harbor"),
          at("feast", "1200-05-02", "tower"),
        ],
      }),
    ).toEqual(["possible two-places: vela, duel, feast"]);
  });

  it("accepts two events in one year, and places that belong together", () => {
    const events = [
      at("duel", "1200-05-02", "harbor"),
      at("feast", "1200-05-02", "tower"),
    ];
    const entities = [person("vela"), ...places];

    expect(
      found({
        calendar,
        entities,
        events: events.map((e) => ({ ...e, date: "1200-01-01" })),
      }),
    ).toEqual([]);
    expect(
      found({
        calendar,
        entities,
        events,
        relationships: [relation("r", "tower", "Stands in", "harbor")],
      }),
    ).toEqual([]);
    expect(
      found({
        calendar,
        entities,
        events,
        pinnedPlaces: [["harbor", "tower"]],
      }),
    ).toEqual([]);
    expect(
      found({
        calendar,
        entities: [
          entities[0]!,
          entities[1]!,
          { ...entities[2]!, region: "The Harbor" },
        ],
        events,
      }),
    ).toEqual([]);
  });
});

describe("Relationships", () => {
  const entities = [person("vela"), person("kael")];

  it.each([
    ["Father of", "Father of", "kael", "vela", "likely"],
    ["Mother of", "Sister of", "vela", "kael", "likely"],
    ["Master of", "Master of", "kael", "vela", "possible"],
  ])("reports %s and %s between the same two", (one, two, from, to, how) => {
    expect(
      found({
        entities,
        relationships: [
          relation("r1", "vela", one, "kael"),
          relation("r2", from, two, to),
        ],
      }),
    ).toEqual([`${how} relationships: vela, kael`]);
  });

  it("accepts the same bond told from both sides, and roles that change", () => {
    const until = {
      event: null,
      date: null,
      dateValue: 1200,
      dateWritten: null,
    };
    const since = {
      event: null,
      date: null,
      dateValue: 1201,
      dateWritten: null,
    };

    expect(
      found({
        entities,
        relationships: [
          relation("r1", "vela", "Mother of", "kael"),
          relation("r2", "kael", "Son of", "vela"),
          relation("r3", "vela", "Married to", "kael"),
          relation("r4", "vela", "Master of", "kael", { end: until }),
          relation("r5", "kael", "Master of", "vela", { start: since }),
          relation("r6", "kael", "Haunted by", "vela"),
        ],
      }),
    ).toEqual([]);
  });

  it("reports a bond that begins after one of the two died", () => {
    const death = event("death", dates(1200));
    const start = {
      event: null,
      date: null,
      dateValue: 1210,
      dateWritten: null,
    };
    const dead = [
      person("vela", [{ status: "Deceased", at: death }]),
      person("kael"),
    ];

    expect(
      found({
        entities: dead,
        relationships: [relation("r", "kael", "Married to", "vela", { start })],
      }),
    ).toEqual(["possible relationships: kael, vela"]);
    expect(
      found({
        entities: dead,
        relationships: [relation("r", "kael", "Worships", "vela", { start })],
      }),
    ).toEqual([]);
  });
});

describe("Names used twice", () => {
  const named = (id: string, name: string, more: Partial<CheckedEntity> = {}) =>
    person(id, [], { name, ...more });
  const always = {
    start: { event: null, date: null, dateValue: null, dateWritten: null },
    end: { event: null, date: null, dateValue: null, dateWritten: null },
  };
  const from = (dateValue: number) => ({
    event: null,
    date: null,
    dateValue,
    dateWritten: null,
  });

  it("reports two records of one type with the same name", () => {
    expect(
      found({
        entities: [
          named("a", "Vela Marsh"),
          named("b", "vela  marsh"),
          named("c", "Kael", { names: [{ name: "Vela Marsh", ...always }] }),
        ],
        lore: [
          { id: "l1", title: "The Tide War" },
          { id: "l2", title: "The Tide War" },
        ],
      }),
    ).toEqual([
      "possible shared-name: a, b, c",
      "possible shared-name: l1, l2",
    ]);
  });

  it("accepts a title that passes on, and a name shared by a place and a person", () => {
    expect(
      found({
        entities: [
          named("a", "Vela", {
            names: [
              { name: "The Warden", start: always.start, end: from(1200) },
            ],
          }),
          named("b", "Kael", {
            names: [{ name: "The Warden", start: from(1200), end: always.end }],
          }),
          named("c", "Avalon"),
          named("d", "Avalon", { type: "LOCATION" }),
        ],
        events: [
          event("e1", dates(1200), { name: "Midwinter Feast" }),
          event("e2", dates(1201), { name: "Midwinter Feast" }),
        ],
        lore: [{ id: "l1", title: "Avalon" }],
      }),
    ).toEqual([]);
  });
});

describe("A name that passes on", () => {
  const siege = event("siege", dates(1200, 1204));
  const open = { event: null, date: null, dateValue: null, dateWritten: null };
  const during = (dateValue: number) => ({ ...open, dateValue });
  const at = { ...open, event: siege };
  const warden = (id: string, name: string, start: object, end: object) =>
    person(id, [], {
      names: [{ name, start: { ...open, ...start }, end: { ...open, ...end } }],
    });

  it("isn't shared when it does so at an event that lasts", () => {
    expect(
      found({
        entities: [
          warden("vela", "The Warden", open, at),
          warden("kael", "The Warden", at, open),
        ],
        events: [siege],
      }),
    ).toEqual([]);
    expect(
      found({
        entities: [
          warden("vela", "The Warden", open, at),
          warden("kael", "The Warden", during(1201), open),
        ],
        events: [siege],
      }),
    ).toEqual(["possible shared-name: vela, kael"]);
  });

  it("gives another problem than another name of the same two", () => {
    const keyOf = (name: string) =>
      checkWorld(
        world({
          entities: [
            warden("vela", name, open, open),
            warden("kael", name, open, open),
          ],
        }),
      )[0]!.key;

    expect(keyOf("The Warden")).toBe(keyOf("the warden"));
    expect(keyOf("The Warden")).not.toBe(keyOf("The Heir"));
  });
});

describe("The key of a problem", () => {
  const problem = (year: number, name = "late") => {
    const death = event("death", dates(1230));
    return checkWorld(
      world({
        entities: [person("vela", [{ status: "Died", at: death }])],
        events: [
          death,
          event("late", dates(year), { name, entities: [attends("vela")] }),
        ],
      }),
    )[0]!.key;
  };

  it("stays while the dates stay, and changes with them", () => {
    expect(problem(1240)).toBe(problem(1240, "The late feast"));
    expect(problem(1240)).not.toBe(problem(1241));
  });
});

describe("Dates in a world's own months", () => {
  const calendar = {
    mode: "custom" as const,
    labels: { ...NO_LABELS, suffix: " AR" },
    months: TEST_CALENDAR,
  };
  /** The position of a date's first day, and what its author wrote. */
  const written = (
    [dateValue, dateWritten]: [number, string],
    end?: [number, string],
  ): EventDates => ({
    date: dateWritten,
    dateValue,
    dateWritten,
    endDate: end?.[1] ?? null,
    endDateValue: end?.[0] ?? null,
    endDateWritten: end?.[1] ?? null,
  });
  const harvest: [number, string] = [1182.4, "1182/m2"];
  const harvestTenth: [number, string] = [1182.49, "1182/m2/10"];
  const frostfall: [number, string] = [1182.7, "1182/m3"];
  const messages = (parts: Partial<CheckedWorld>) =>
    checkWorld(world({ calendar, ...parts })).map(({ message }) => message);

  it("accepts an appearance on a day of the month that someone died in", () => {
    const death = event("fall", written(harvest));
    const feast = event("feast", written(harvestTenth), {
      entities: [attends("vela")],
    });

    expect(
      messages({
        entities: [person("vela", [{ status: "Deceased", at: death }])],
        events: [death, feast],
      }),
    ).toEqual([]);
  });

  it("reports an appearance in the month after a death, in the world's words", () => {
    const death = event("fall", written(harvest));
    const feast = event("feast", written(frostfall), {
      entities: [attends("vela")],
    });

    expect(
      messages({
        entities: [person("vela", [{ status: "Deceased", at: death }])],
        events: [death, feast],
      }),
    ).toEqual([
      "vela takes part in “feast” (Frostfall 1182 AR), after “fall” (Harvest 1182 AR).",
    ]);
  });

  it("reads a birth in the month of a death as the earlier of the two", () => {
    const birth = event("birth", written(harvestTenth));
    const death = event("fall", written(harvest));

    expect(
      messages({
        entities: [
          person("vela", [
            { status: "Born", at: birth },
            { status: "Deceased", at: death },
          ]),
        ],
        events: [birth, death],
      }),
    ).toEqual([]);
  });

  it("accepts an event that ends in the month it starts in", () => {
    expect(
      messages({ events: [event("siege", written(harvestTenth, harvest))] }),
    ).toEqual([]);
  });

  it("reports an event that ends in an earlier month", () => {
    expect(
      messages({ events: [event("siege", written(frostfall, harvest))] }),
    ).toEqual([
      "“siege” ends (Harvest 1182 AR) before it starts (Frostfall 1182 AR).",
    ]);
  });

  it("accepts an event on a day of the month that its era ends in", () => {
    const era = {
      id: "era",
      name: "Tides",
      startDate: 1100,
      startWritten: "1100",
      endDate: 1182.4,
      endWritten: "1182/m2",
    };
    const at = (id: string, when: [number, string]) =>
      event(id, written(when), { eraId: "era" });

    expect(
      messages({
        eras: [era],
        events: [at("feast", harvestTenth), at("frost", frostfall)],
      }),
    ).toEqual(["“frost” (Frostfall 1182 AR) is outside its era, “Tides”."]);
  });

  it("counts an age by the days of the world's own year", () => {
    const birth = event("birth", written([1150.49, "1150/m2/10"]));
    const death = event("fall", written(harvestTenth));
    const lived = (age: string) =>
      messages({
        entities: [
          person(
            "vela",
            [
              { status: "Born", at: birth },
              { status: "Deceased", at: death },
            ],
            { age },
          ),
        ],
        events: [birth, death],
      });

    expect(lived("33")).toEqual([]);
    expect(lived("34")).toEqual([
      "vela is given the age 34, but lived for 32 years, from “birth” (10 Harvest 1150 AR) to “fall” (10 Harvest 1182 AR).",
    ]);
  });

  it("accepts two memberships of a rank that meet in one month", () => {
    const bound = ([dateValue, dateWritten]: [number, string]) => ({
      event: null,
      date: null,
      dateValue,
      dateWritten,
    });

    expect(
      messages({
        entities: [person("vela"), person("kael")],
        relationships: [
          relation("r1", "vela", "Master of", "kael", { end: bound(harvest) }),
          relation("r2", "kael", "Master of", "vela", {
            start: bound(harvestTenth),
          }),
        ],
      }),
    ).toEqual([]);
  });
});
