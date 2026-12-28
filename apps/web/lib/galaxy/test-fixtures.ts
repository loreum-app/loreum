import type {
  EntityAge,
  GalaxyEntity,
  GalaxyPayload,
  GalaxyRelationship,
  RelationshipBound,
} from "@loreum/types";

const calendar: GalaxyPayload["calendar"] = {
  timelineMode: "custom",
  timelineStart: null,
  timelineEnd: null,
  timelineLabelPrefix: null,
  timelineLabelSuffix: " ABY",
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: " BBY",
  timelineZeroSide: "before",
  timelineCalendar: null,
  mapRange: null,
};

function entity(
  id: string,
  name: string,
  type: GalaxyEntity["type"],
  life: GalaxyEntity["life"],
  statuses: GalaxyEntity["statuses"],
  extra: Partial<GalaxyEntity> = {},
): GalaxyEntity {
  return {
    id,
    slug: id,
    name,
    type,
    itemType: null,
    summary: `${name} is part of the saga.`,
    imageUrl: null,
    imageCrop: null,
    tags: [],
    otherNames: [],
    gender: null,
    pronouns: null,
    life,
    statuses,
    ...extra,
  };
}

const entities: GalaxyEntity[] = [
  entity(
    "anakin",
    "Anakin Skywalker",
    "CHARACTER",
    { start: -41, end: 4, endDate: "4 ABY" },
    [
      { status: "Born", position: -41 },
      { status: "Deceased", position: 4 },
    ],
    { otherNames: ["Darth Vader"], tags: ["Jedi", "Sith"] },
  ),
  entity(
    "luke",
    "Luke Skywalker",
    "CHARACTER",
    { start: -19, end: null, endDate: null },
    [{ status: "Born", position: -19 }],
    { tags: ["Jedi"] },
  ),
  entity(
    "leia",
    "Leia Organa",
    "CHARACTER",
    { start: -19, end: null, endDate: null },
    [{ status: "Born", position: -19 }],
    { tags: ["Rebel"] },
  ),
  entity(
    "padme",
    "Padmé Amidala",
    "CHARACTER",
    { start: -46, end: -19, endDate: "19 BBY" },
    [
      { status: "Born", position: -46 },
      { status: "Deceased", position: -19 },
    ],
  ),
  entity(
    "rebels",
    "Rebel Alliance",
    "ORGANIZATION",
    { start: -2, end: 4, endDate: "4 ABY" },
    [
      { status: "Founded", position: -2 },
      { status: "Dissolved", position: 4 },
    ],
    { tags: ["Rebel"] },
  ),
  entity(
    "tatooine",
    "Tatooine",
    "LOCATION",
    { start: null, end: null, endDate: null },
    [],
  ),
];

const birthBound: RelationshipBound = {
  eventId: "birth",
  eventName: "Birth of the twins",
  eventDate: "19 BBY",
  eventDateWritten: null,
  date: null,
  dateValue: null,
  dateWritten: null,
  needsEvent: false,
};

function dateBound(date: string, dateValue: number): RelationshipBound {
  return {
    eventId: null,
    eventName: null,
    eventDate: null,
    eventDateWritten: null,
    date,
    dateValue,
    dateWritten: null,
    needsEvent: false,
  };
}

function characterAge(years: number): EntityAge {
  return { kind: "character", years, ended: false, endDate: null };
}

function relationship(
  fields: Pick<
    GalaxyRelationship,
    | "id"
    | "sourceEntityId"
    | "targetEntityId"
    | "kind"
    | "label"
    | "targetLabel"
    | "start"
    | "end"
    | "period"
  > &
    Partial<GalaxyRelationship>,
): GalaxyRelationship {
  return {
    secret: false,
    meaning: null,
    bidirectional: false,
    family: null,
    description: null,
    sourceAge: null,
    targetAge: null,
    ...fields,
  };
}

const relationships: GalaxyRelationship[] = [
  relationship({
    id: "r1",
    sourceEntityId: "anakin",
    targetEntityId: "luke",
    kind: "general",
    label: "Father of",
    targetLabel: "Son of",
    start: birthBound,
    end: null,
    period: { start: -19, end: null },
    sourceAge: characterAge(22),
    targetAge: characterAge(0),
  }),
  relationship({
    id: "r2",
    sourceEntityId: "anakin",
    targetEntityId: "leia",
    kind: "general",
    label: "Father of",
    targetLabel: "Daughter of",
    start: birthBound,
    end: null,
    period: { start: -19, end: null },
  }),
  relationship({
    id: "r3",
    sourceEntityId: "luke",
    targetEntityId: "leia",
    kind: "general",
    label: "Twin of",
    targetLabel: "Twin of",
    bidirectional: true,
    family: null,
    start: birthBound,
    end: null,
    period: { start: -19, end: null },
  }),
  relationship({
    id: "r4",
    sourceEntityId: "leia",
    targetEntityId: "rebels",
    kind: "membership",
    label: "Leader of",
    targetLabel: "Led by",
    start: dateBound("2 BBY", -2),
    end: dateBound("4 ABY", 4),
    period: { start: -2, end: 4 },
    sourceAge: characterAge(17),
    targetAge: { kind: "organization", years: 0, ended: false, endDate: null },
  }),
  relationship({
    id: "r5",
    sourceEntityId: "luke",
    targetEntityId: "anakin",
    kind: "general",
    label: "Confronted",
    targetLabel: "Confronted by",
    start: dateBound("3 ABY", 3),
    end: dateBound("4 ABY", 4),
    period: { start: 3, end: 4 },
  }),
  relationship({
    id: "r6",
    sourceEntityId: "anakin",
    targetEntityId: "padme",
    kind: "general",
    label: "Married to",
    targetLabel: "Married to",
    bidirectional: true,
    family: null,
    start: dateBound("22 BBY", -22),
    end: dateBound("19 BBY", -19),
    period: { start: -22, end: -19 },
  }),
  relationship({
    id: "r7",
    sourceEntityId: "luke",
    targetEntityId: "tatooine",
    kind: "general",
    label: "Raised on",
    targetLabel: null,
    start: null,
    end: dateBound("0 BBY", 0),
    period: { start: null, end: 0 },
  }),
];

export function galaxyFixture(
  overrides: Partial<GalaxyPayload> = {},
): GalaxyPayload {
  return {
    world: {
      name: "Star Wars",
      slug: "star-wars",
      description: null,
    },
    calendar,
    range: { start: -46, end: 4 },
    entities,
    relationships,
    events: [
      {
        id: "birth",
        name: "Birth of the twins",
        start: -19,
        end: -19,
        significance: "critical",
        eraId: null,
        entityIds: ["luke", "leia", "padme"],
      },
      {
        id: "yavin",
        name: "Battle of Yavin",
        start: 0,
        end: 0,
        significance: "critical",
        eraId: null,
        entityIds: ["luke", "leia"],
      },
      {
        id: "endor",
        name: "Battle of Endor",
        start: 4,
        end: 4,
        significance: "major",
        eraId: null,
        entityIds: ["anakin", "luke", "leia"],
      },
    ],
    eras: [
      {
        id: "empire",
        slug: "empire",
        name: "Rise of the Empire",
        color: null,
        start: -32,
        end: 0,
      },
      {
        id: "rebellion",
        slug: "rebellion",
        name: "Galactic Civil War",
        color: null,
        start: 0,
        end: 4,
      },
    ],
    ...overrides,
  };
}
