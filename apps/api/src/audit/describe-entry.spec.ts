import { describe, expect, it } from "vitest";
import type { FieldDefinition } from "@loreum/types";
import {
  DescribableEntry,
  DescribeContext,
  describeEntry,
  entityRefValues,
} from "./describe-entry";

const noContext: DescribeContext = {
  fieldSchemas: new Map(),
  entityNames: new Map(),
  usePronouns: true,
  formats: new Map(),
};

const ostin = {
  id: "cmx3tplpe002ke051l28yk2u7",
  name: "Brother Ostin",
  slug: "brother-ostin",
  type: "CHARACTER",
  status: "alive",
  species: "human",
  age: "52",
  description: null,
  tags: [],
  images: [],
  customFields: {},
};

function update(
  targetModel: string,
  beforeData: Record<string, unknown>,
  afterData: Record<string, unknown>,
): DescribableEntry {
  return {
    operation: "UPDATE",
    targetModel,
    targetId: "record-1",
    beforeData,
    afterData,
  };
}

describe("describeEntry", () => {
  it("says that a restore took away the layout of a tree", () => {
    const layout = {
      itemType: { name: "Skill" },
      linkEntity: null,
      direction: "up",
      arranged: true,
      cardLayout: "a1",
      levels: { line: { text: "Level 5", forward: 100 } },
    };

    expect(
      describeEntry(
        {
          operation: "DELETE",
          targetModel: "TreeLayout",
          targetId: "record-1",
          beforeData: layout,
          afterData: null,
        },
        noContext,
      ),
    ).toEqual({
      record: { kind: "tree", name: "Skill" },
      summary: "Cleared the layout of the Skill tree",
      changes: [],
    });
  });

  it("says when an author clears a players' present whose event was lost", () => {
    const world = (playersNowSet: boolean) => ({
      name: "Saltmere",
      playersNowSet,
      playersNowEventId: null,
      playersNowDate: null,
      playersNowValue: null,
    });

    expect(
      describeEntry(update("Project", world(true), world(false)), noContext)
        .changes,
    ).toMatchObject([
      { label: "Players' present", before: "A deleted event", after: "None" },
    ]);
  });

  describe("created and deleted records", () => {
    it("names the kind and name of a created character", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "Entity",
            targetId: "record-1",
            beforeData: null,
            afterData: ostin,
          },
          noContext,
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Created character Brother Ostin",
        changes: [],
      });
    });

    it("names a deleted location from its last state", () => {
      expect(
        describeEntry(
          {
            operation: "DELETE",
            targetModel: "Entity",
            targetId: "record-1",
            beforeData: { id: "loc1", name: "Saltmere", type: "LOCATION" },
            afterData: null,
          },
          noContext,
        ),
      ).toEqual({
        record: { kind: "location", name: "Saltmere" },
        summary: "Deleted location Saltmere",
        changes: [],
      });
    });

    it("calls an item by its custom type's name", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "Entity",
            targetId: "record-1",
            beforeData: null,
            afterData: {
              name: "Box",
              type: "ITEM",
              itemTypeId: "type1",
              itemType: "Relic",
            },
          },
          noContext,
        ).summary,
      ).toBe("Created Relic Box");
    });

    it("describes a relationship by its two entities and label", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "Relationship",
            targetId: "record-1",
            beforeData: null,
            afterData: {
              label: "commands",
              sourceEntityId: "e1",
              sourceEntity: "The Hollow Regent",
              targetEntityId: "e2",
              targetEntity: "The Sunken Crown",
            },
          },
          noContext,
        ),
      ).toEqual({
        record: {
          kind: "relationship",
          name: "The Hollow Regent commands The Sunken Crown",
        },
        summary:
          "Created relationship The Hollow Regent commands The Sunken Crown",
        changes: [],
      });
    });

    it("reads entity names stored as objects by older entries", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "Relationship",
            targetId: "record-1",
            beforeData: null,
            afterData: {
              label: "commands",
              sourceEntity: { id: "e1", name: "The Hollow Regent" },
              targetEntity: { id: "e2", name: "The Sunken Crown" },
              sourceEntityId: "e1",
              targetEntityId: "e2",
            },
          },
          noContext,
        ).record,
      ).toEqual({
        kind: "relationship",
        name: "The Hollow Regent commands The Sunken Crown",
      });
    });

    it("refers to records without a name by their kind", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "StyleGuide",
            targetId: "record-1",
            beforeData: null,
            afterData: { pov: "first" },
          },
          noContext,
        ),
      ).toEqual({
        record: { kind: "style guide", name: null },
        summary: "Created the style guide",
        changes: [],
      });
    });
  });

  describe("field changes", () => {
    it("states a relationship's period change as one Period field", () => {
      const fatherOf = {
        label: "Father of",
        sourceEntity: "Anakin Skywalker",
        targetEntity: "Luke Skywalker",
        period: null,
      };
      expect(
        describeEntry(
          update("Relationship", fatherOf, {
            ...fatherOf,
            period: "from Battle of Yavin to 0004-05-01",
          }),
          noContext,
        ).changes,
      ).toEqual([
        {
          kind: "value",
          field: "period",
          label: "Period",
          summary: "Set period to from Battle of Yavin to 0004-05-01",
          before: null,
          after: "from Battle of Yavin to 0004-05-01",
        },
      ]);
    });

    it("states clearing a record's secret mark in words", () => {
      const pact = { name: "The Pact", secret: true };
      expect(
        describeEntry(
          update("TimelineEvent", pact, { ...pact, secret: false }),
          noContext,
        ),
      ).toEqual({
        record: { kind: "timeline event", name: "The Pact" },
        summary: "Unmarked as secret",
        changes: [
          {
            kind: "value",
            field: "secret",
            label: "Secret",
            summary: "Unmarked as secret",
            before: "Yes",
            after: "No",
          },
        ],
      });
    });

    it("states a select field's change with its option labels", () => {
      expect(
        describeEntry(
          update("Entity", ostin, { ...ostin, status: "deceased" }),
          noContext,
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Changed status from Alive to Deceased",
        changes: [
          {
            kind: "value",
            field: "status",
            label: "Status",
            summary: "Changed status from Alive to Deceased",
            before: "Alive",
            after: "Deceased",
          },
        ],
      });
    });

    it("uses an organization's own status labels", () => {
      const guild = { name: "Ember Choir", type: "ORGANIZATION", status: null };
      expect(
        describeEntry(
          update("Entity", guild, { ...guild, status: "underground" }),
          noContext,
        ).summary,
      ).toBe("Set status to Underground");
    });

    it("shows a stored value that is not a listed option as stored", () => {
      expect(
        describeEntry(
          update(
            "Entity",
            { ...ostin, status: "Alive" },
            { ...ostin, status: "Missing" },
          ),
          noContext,
        ).summary,
      ).toBe("Changed status from Alive to Missing");
    });

    it("says a field was cleared when its new value is empty", () => {
      expect(
        describeEntry(update("Entity", ostin, { ...ostin, age: "" }), noContext)
          .changes,
      ).toEqual([
        {
          kind: "value",
          field: "age",
          label: "Age",
          summary: "Cleared age",
          before: "52",
          after: null,
        },
      ]);
    });

    it("names every changed field in one sentence and lists each change", () => {
      expect(
        describeEntry(
          update("Entity", ostin, {
            ...ostin,
            status: "deceased",
            species: "synth",
          }),
          noContext,
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Changed status and species",
        changes: [
          {
            kind: "value",
            field: "status",
            label: "Status",
            summary: "Changed status from Alive to Deceased",
            before: "Alive",
            after: "Deceased",
          },
          {
            kind: "value",
            field: "species",
            label: "Species",
            summary: "Changed species from Human to Synth",
            before: "Human",
            after: "Synth",
          },
        ],
      });
    });

    it("uses an Oxford comma for three fields", () => {
      expect(
        describeEntry(
          update("Entity", ostin, {
            ...ostin,
            status: "deceased",
            species: "synth",
            age: "53",
          }),
          noContext,
        ).summary,
      ).toBe("Changed status, species, and age");
    });

    it("reports a long text field as edited and keeps both versions", () => {
      const before = { ...ostin, description: "An archivist." };
      const after = { ...ostin, description: "An archivist and a heretic." };
      expect(describeEntry(update("Entity", before, after), noContext)).toEqual(
        {
          record: { kind: "character", name: "Brother Ostin" },
          summary: "Edited description",
          changes: [
            {
              kind: "text",
              field: "description",
              label: "Description",
              summary: "Edited description",
              before: "An archivist.",
              after: "An archivist and a heretic.",
            },
          ],
        },
      );
    });

    it("labels a scene's manuscript text as the manuscript", () => {
      const scene = { title: "Arrival", content: null, wordCount: 0 };
      expect(
        describeEntry(
          update("Scene", scene, {
            ...scene,
            content: "The tide came in.",
            wordCount: 4,
          }),
          noContext,
        ).changes,
      ).toEqual([
        {
          kind: "text",
          field: "content",
          label: "Manuscript",
          summary: "Added manuscript",
          before: null,
          after: "The tide came in.",
        },
      ]);
    });

    it("lists tags added and removed", () => {
      expect(
        describeEntry(
          update(
            "Entity",
            { ...ostin, tags: ["Villain"] },
            { ...ostin, tags: ["Hero", "Scholar"] },
          ),
          noContext,
        ).changes,
      ).toEqual([
        {
          kind: "list",
          field: "tags",
          label: "Tags",
          summary: "Added tags Hero and Scholar and removed tag Villain",
          added: ["Hero", "Scholar"],
          removed: ["Villain"],
        },
      ]);
    });

    it("names a changed reference by the referenced record's name", () => {
      const scene = {
        title: "Arrival",
        locationId: "loc1",
        location: "Saltmere",
      };
      expect(
        describeEntry(
          update("Scene", scene, {
            ...scene,
            locationId: "loc2",
            location: "Emberhold",
          }),
          noContext,
        ).changes,
      ).toEqual([
        {
          kind: "value",
          field: "location",
          label: "Location",
          summary: "Changed location from Saltmere to Emberhold",
          before: "Saltmere",
          after: "Emberhold",
        },
      ]);
    });

    it("describes a reference to a deleted record without its id", () => {
      expect(
        describeEntry(
          update(
            "Scene",
            { title: "Arrival", locationId: "gone1" },
            { title: "Arrival", locationId: null },
          ),
          noContext,
        ).summary,
      ).toBe("Cleared location");
      expect(
        describeEntry(
          update(
            "Scene",
            { title: "Arrival", locationId: null },
            { title: "Arrival", locationId: "gone1" },
          ),
          noContext,
        ).summary,
      ).toBe("Set location to a deleted location");
    });

    it("ignores a referenced record's rename when the reference did not change", () => {
      expect(
        describeEntry(
          update(
            "Scene",
            { title: "Arrival", locationId: "loc1", location: "Saltmere" },
            { title: "Arrival", locationId: "loc1", location: "Salt Mere" },
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "scene", name: "Arrival" },
        summary: "Updated scene Arrival",
        changes: [],
      });
    });

    it("reports a timeline event's date once, not also its derived value", () => {
      const event = {
        name: "Tidewalker exodus",
        date: "Year 468 AR",
        dateValue: 468,
        sortOrder: 4,
      };
      expect(
        describeEntry(
          update("TimelineEvent", event, {
            ...event,
            date: "Year 470 AR",
            dateValue: 470,
            sortOrder: 5,
          }),
          noContext,
        ).changes,
      ).toEqual([
        {
          kind: "value",
          field: "date",
          label: "Date",
          summary: "Changed date from Year 468 AR to Year 470 AR",
          before: "Year 468 AR",
          after: "Year 470 AR",
        },
      ]);
    });

    it("falls back to the record when nothing visible changed", () => {
      expect(describeEntry(update("Entity", ostin, ostin), noContext)).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Updated character Brother Ostin",
        changes: [],
      });
    });

    it("describes a record of an unknown model without ids or JSON", () => {
      expect(
        describeEntry(
          update(
            "Map",
            { id: "map1", name: "Old Coast", gridId: "g1", terrain: { a: 1 } },
            { id: "map1", name: "Old Coast", gridId: "g2", terrain: { a: 2 } },
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "map", name: "Old Coast" },
        summary: "Changed grid and terrain",
        changes: [
          {
            kind: "other",
            field: "grid",
            label: "Grid",
            summary: "Changed grid",
          },
          {
            kind: "other",
            field: "terrain",
            label: "Terrain",
            summary: "Changed terrain",
          },
        ],
      });
    });
  });

  describe("custom fields", () => {
    const schema: FieldDefinition[] = [
      {
        key: "rank",
        label: "Rank",
        type: "select",
        options: ["Novice", "Elder"],
      },
      { key: "mentor", label: "Mentor", type: "entity_ref" },
      { key: "reach", label: "Reach", type: "number", unit: "leagues" },
      { key: "skills", label: "Skills", type: "multi_select", options: [] },
    ];
    const context: DescribeContext = {
      fieldSchemas: new Map([["CHARACTER", schema]]),
      entityNames: new Map([["e-vell", "Mother Vell"]]),
      usePronouns: true,
      formats: new Map(),
    };

    it("uses the schema's labels, entity names, and units", () => {
      expect(
        describeEntry(
          update(
            "Entity",
            {
              ...ostin,
              customFields: { rank: "Novice", reach: 3, skills: ["Archery"] },
            },
            {
              ...ostin,
              customFields: {
                rank: "Elder",
                mentor: "e-vell",
                reach: 5,
                skills: ["Archery", "Lore"],
              },
            },
          ),
          context,
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Changed rank, mentor, reach, and skills",
        changes: [
          {
            kind: "value",
            field: "customFields.rank",
            label: "Rank",
            summary: "Changed rank from Novice to Elder",
            before: "Novice",
            after: "Elder",
          },
          {
            kind: "value",
            field: "customFields.mentor",
            label: "Mentor",
            summary: "Set mentor to Mother Vell",
            before: null,
            after: "Mother Vell",
          },
          {
            kind: "value",
            field: "customFields.reach",
            label: "Reach",
            summary: "Changed reach from 3 leagues to 5 leagues",
            before: "3 leagues",
            after: "5 leagues",
          },
          {
            kind: "list",
            field: "customFields.skills",
            label: "Skills",
            summary: "Added Lore to skills",
            added: ["Lore"],
            removed: [],
          },
        ],
      });
    });

    it("writes number values as the character sheet shows them", () => {
      const sheet: FieldDefinition[] = [
        { key: "xp", label: "Experience points", type: "number", unit: "XP" },
        {
          key: "initiative",
          label: "Initiative bonus",
          type: "number",
          format: "signed",
        },
        {
          key: "crit",
          label: "Critical strike",
          type: "number",
          format: "percent",
          decimals: 1,
        },
        { key: "ac", label: "AC", type: "number" },
      ];
      expect(
        describeEntry(
          update(
            "Entity",
            { ...ostin, customFields: {} },
            {
              ...ostin,
              customFields: { xp: 6500, initiative: -1, crit: 0.253, ac: 18 },
            },
          ),
          { ...context, fieldSchemas: new Map([["CHARACTER", sheet]]) },
        ).changes.map((change) => change.summary),
      ).toEqual([
        "Set experience points to 6,500 XP",
        "Set initiative bonus to \u22121",
        "Set critical strike to 25.3%",
        "Set AC to 18",
      ]);
    });

    it("writes pool values as current and maximum", () => {
      const sheet: FieldDefinition[] = [
        { key: "hit_points", label: "Hit points", type: "pool" },
      ];
      expect(
        describeEntry(
          update(
            "Entity",
            {
              ...ostin,
              customFields: { hit_points: { current: 45, max: 45 } },
            },
            {
              ...ostin,
              customFields: { hit_points: { current: 31, max: 45 } },
            },
          ),
          { ...context, fieldSchemas: new Map([["CHARACTER", sheet]]) },
        ).changes,
      ).toEqual([
        {
          kind: "value",
          field: "customFields.hit_points",
          label: "Hit points",
          summary: "Changed hit points from 45 / 45 to 31 / 45",
          before: "45 / 45",
          after: "31 / 45",
        },
      ]);
    });

    it("names a value of a field no longer in the schema from its key", () => {
      expect(
        describeEntry(
          update(
            "Entity",
            { ...ostin, customFields: { shield_strength: "12" } },
            { ...ostin, customFields: {} },
          ),
          context,
        ).summary,
      ).toBe("Cleared shield strength");
    });

    describe("tables", () => {
      const attacks: FieldDefinition = {
        key: "attacks",
        label: "Attacks",
        type: "table",
        columns: [
          { key: "name", label: "Name", type: "text" },
          { key: "damage", label: "Damage", type: "number" },
          { key: "hits", label: "Hits", type: "number" },
        ],
      };
      const tableContext: DescribeContext = {
        ...context,
        fieldSchemas: new Map([["CHARACTER", [attacks]]]),
      };
      const slash = { id: "r1", cells: { name: "Slash", damage: 10, hits: 3 } };
      const fireball = { id: "r2", cells: { name: "Fireball", damage: 50 } };
      const volley = {
        id: "r3",
        cells: { name: "Volley", damage: 7, hits: 5 },
      };
      const describeRows = (before: object[], after: object[]) =>
        describeEntry(
          update(
            "Entity",
            { ...ostin, customFields: { attacks: before } },
            { ...ostin, customFields: { attacks: after } },
          ),
          tableContext,
        );

      it("names a row moved to the top by where it went", () => {
        expect(
          describeRows([slash, fireball, volley], [volley, slash, fireball]),
        ).toEqual({
          record: { kind: "character", name: "Brother Ostin" },
          summary: "Attacks: moved Volley to first",
          changes: [
            {
              kind: "order",
              field: "customFields.attacks",
              label: "Attacks",
              summary: "Attacks: moved Volley to first",
              before: ["Slash", "Fireball", "Volley"],
              after: ["Volley", "Slash", "Fireball"],
            },
          ],
        });
      });

      it("names rows moved to the bottom or after another row", () => {
        expect(
          describeRows([slash, fireball, volley], [fireball, volley, slash])
            .summary,
        ).toBe("Attacks: moved Slash to last");
        expect(
          describeRows(
            [slash, fireball, volley, { id: "r4", cells: { name: "Bite" } }],
            [fireball, volley, slash, { id: "r4", cells: { name: "Bite" } }],
          ).summary,
        ).toBe("Attacks: moved Slash after Volley");
      });

      it("says rows were reordered when more than two moved", () => {
        const rows = ["A", "B", "C", "D", "E"].map((name) => ({
          id: name,
          cells: { name },
        }));
        expect(describeRows(rows, [...rows].reverse()).summary).toBe(
          "Attacks: reordered rows",
        );
      });

      it("reads one cell edited in a reordered table as one sentence about the table", () => {
        const edited = describeRows(
          [slash, fireball, volley],
          [
            volley,
            slash,
            { ...fireball, cells: { ...fireball.cells, damage: 60 } },
          ],
        );

        expect(edited.summary).toBe(
          "Attacks: changed Fireball › Damage and moved Volley to first",
        );
        expect(edited.changes.map((change) => change.summary)).toEqual([
          "Attacks › Fireball: Damage 50 → 60",
          "Attacks: moved Volley to first",
        ]);
      });

      it("states a single cell edit with its old and new value", () => {
        expect(
          describeRows(
            [slash, fireball],
            [slash, { ...fireball, cells: { ...fireball.cells, damage: 60 } }],
          ).summary,
        ).toBe("Attacks › Fireball: Damage 50 → 60");
      });

      it("names the rows whose cells changed when several rows changed", () => {
        expect(
          describeRows(
            [slash, fireball],
            [
              { ...slash, cells: { ...slash.cells, hits: 4 } },
              { ...fireball, cells: { ...fireball.cells, damage: 60 } },
            ],
          ).summary,
        ).toBe("Attacks: changed Slash and Fireball");
      });

      it("counts a table as one field when other fields changed too", () => {
        const sheet: FieldDefinition[] = [
          attacks,
          { key: "level", label: "Level", type: "number" },
        ];
        expect(
          describeEntry(
            update(
              "Entity",
              {
                ...ostin,
                customFields: { level: 3, attacks: [slash, fireball] },
              },
              {
                ...ostin,
                customFields: {
                  level: 4,
                  attacks: [
                    fireball,
                    { ...slash, cells: { ...slash.cells, hits: 4 } },
                  ],
                },
              },
            ),
            { ...context, fieldSchemas: new Map([["CHARACTER", sheet]]) },
          ).summary,
        ).toBe("Changed attacks and level");
      });
    });

    it("finds the entity ids that entity_ref values point at", () => {
      expect(
        entityRefValues(
          update(
            "Entity",
            { ...ostin, customFields: { mentor: "e-old" } },
            { ...ostin, customFields: { mentor: "e-vell", rank: "Elder" } },
          ),
          context.fieldSchemas,
        ),
      ).toEqual(["e-old", "e-vell"]);
    });
  });

  describe("gallery", () => {
    function galleryUpdate(before: string[], after: string[]) {
      return describeEntry(
        update(
          "Entity",
          { ...ostin, images: before },
          { ...ostin, images: after },
        ),
        noContext,
      );
    }

    it("reports an image added to the gallery", () => {
      expect(galleryUpdate([], ["1. Box (profile)"])).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Added image 'Box' to the gallery",
        changes: [
          {
            kind: "other",
            field: "images",
            label: "Gallery",
            summary: "Added image 'Box' to the gallery",
          },
          {
            kind: "other",
            field: "images",
            label: "Gallery",
            summary: "Set 'Box' as the profile image",
          },
        ],
      });
    });

    it("reports a new profile image", () => {
      expect(
        galleryUpdate(
          ["1. Box (profile)", "2. Kumar"],
          ["1. Box", "2. Kumar (profile)"],
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Set 'Kumar' as the profile image",
        changes: [
          {
            kind: "other",
            field: "images",
            label: "Gallery",
            summary: "Set 'Kumar' as the profile image",
          },
        ],
      });
    });

    it("reports a removed profile image and the image that replaced it", () => {
      expect(
        galleryUpdate(
          ["1. Clone Wars (profile)", "2. Rebels"],
          ["1. Rebels (profile)"],
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Removed image 'Clone Wars' from the gallery",
        changes: [
          {
            kind: "other",
            field: "images",
            label: "Gallery",
            summary: "Removed image 'Clone Wars' from the gallery",
          },
          {
            kind: "other",
            field: "images",
            label: "Gallery",
            summary: "Set 'Rebels' as the profile image",
          },
        ],
      });
    });

    it("reports a label given to an untitled image in place", () => {
      expect(
        galleryUpdate(
          [
            "1. Untitled image (profile)",
            "2. Untitled image",
            "3. Untitled image",
          ],
          ["1. Box (profile)", "2. Untitled image", "3. Untitled image"],
        ).changes,
      ).toEqual([
        {
          kind: "value",
          field: "images",
          label: "Gallery",
          summary: "Labeled an untitled image 'Box'",
          before: null,
          after: "Box",
        },
      ]);
    });

    it("reports a caption added to an image", () => {
      expect(
        galleryUpdate(["1. Box (profile)"], ["1. Box: This is a box (profile)"])
          .changes,
      ).toEqual([
        {
          kind: "text",
          field: "images",
          label: "Gallery",
          summary: "Added a caption to image 'Box'",
          before: null,
          after: "This is a box",
        },
      ]);
    });

    it("reports an image repositioned in its frame, keeping its caption", () => {
      expect(
        galleryUpdate(
          ["1. Box: Front view (profile)", "2. Kumar"],
          ["1. Box: Front view (crop 50%, 15%) (profile)", "2. Kumar"],
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Repositioned image 'Box' in its frame",
        changes: [
          {
            kind: "other",
            field: "images",
            label: "Gallery",
            summary: "Repositioned image 'Box' in its frame",
          },
        ],
      });
    });

    it("reports an image moved back to the center", () => {
      expect(
        galleryUpdate(
          ["1. Untitled image (crop 20.5%, 50%)"],
          ["1. Untitled image"],
        ).changes,
      ).toEqual([
        {
          kind: "other",
          field: "images",
          label: "Gallery",
          summary: "Centered an untitled image",
        },
      ]);
    });

    it("reports a reorder of the same images", () => {
      expect(
        galleryUpdate(
          ["1. Box (profile)", "2. Kumar", "3. Burn bright"],
          ["1. Box (profile)", "2. Burn bright", "3. Kumar"],
        ).changes,
      ).toEqual([
        {
          kind: "order",
          field: "images",
          label: "Gallery",
          summary: "Reordered the gallery",
          before: ["Box", "Kumar", "Burn bright"],
          after: ["Box", "Burn bright", "Kumar"],
        },
      ]);
    });

    it("does not report the profile image link as a separate change", () => {
      expect(
        describeEntry(
          update(
            "Entity",
            {
              ...ostin,
              images: ["1. Box (profile)", "2. Kumar"],
              imageUrl: "a",
            },
            {
              ...ostin,
              images: ["1. Box", "2. Kumar (profile)"],
              imageUrl: "b",
            },
          ),
          noContext,
        ).summary,
      ).toBe("Set 'Kumar' as the profile image");
    });
  });

  describe("other record parts", () => {
    it("reports infobox facts added, changed, and removed", () => {
      const article = {
        title: "The Flood",
        infobox: [
          { label: "Began", value: "468 AR" },
          { label: "Cause", value: "Unknown" },
        ],
      };
      expect(
        describeEntry(
          update("LoreArticle", article, {
            ...article,
            infobox: [
              { label: "Began", value: "470 AR" },
              { label: "Ended", value: "534 AR" },
            ],
          }),
          noContext,
        ),
      ).toEqual({
        record: { kind: "lore article", name: "The Flood" },
        summary: "Changed infobox",
        changes: [
          {
            kind: "value",
            field: "infobox.Began",
            label: "Infobox",
            summary: "Changed Began in the infobox from 468 AR to 470 AR",
            before: "468 AR",
            after: "470 AR",
          },
          {
            kind: "value",
            field: "infobox.Ended",
            label: "Infobox",
            summary: "Added Ended to the infobox",
            before: null,
            after: "534 AR",
          },
          {
            kind: "value",
            field: "infobox.Cause",
            label: "Infobox",
            summary: "Removed Cause from the infobox",
            before: "Unknown",
            after: null,
          },
        ],
      });
    });

    it("reports fields added to and removed from a custom type", () => {
      const relic = {
        name: "Relic",
        fieldSchema: [{ key: "age", label: "Age", type: "text" }],
      };
      expect(
        describeEntry(
          update("ItemType", relic, {
            ...relic,
            fieldSchema: [{ key: "origin", label: "Origin", type: "text" }],
          }),
          noContext,
        ),
      ).toEqual({
        record: { kind: "entity type", name: "Relic" },
        summary: "Changed fields",
        changes: [
          {
            kind: "other",
            field: "fieldSchema.origin",
            label: "Fields",
            summary: "Added field Origin",
          },
          {
            kind: "other",
            field: "fieldSchema.age",
            label: "Fields",
            summary: "Removed field Age",
          },
        ],
      });
    });

    it("names the entity type whose built-in custom fields changed", () => {
      expect(
        describeEntry(
          update(
            "EntityFieldSchema",
            { entityType: "CHARACTER", fieldSchema: [] },
            {
              entityType: "CHARACTER",
              fieldSchema: [{ key: "rank", label: "Rank", type: "text" }],
            },
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "custom fields for characters", name: null },
        summary: "Added field Rank",
        changes: [
          {
            kind: "other",
            field: "fieldSchema.rank",
            label: "Fields",
            summary: "Added field Rank",
          },
        ],
      });
    });
  });

  describe("the wiki sheet switch", () => {
    it("says a type's sheet was hidden from the public wiki", () => {
      expect(
        describeEntry(
          update(
            "EntityFieldSchema",
            { entityType: "CHARACTER", fieldSchema: [], showSheetOnWiki: true },
            {
              entityType: "CHARACTER",
              fieldSchema: [],
              showSheetOnWiki: false,
            },
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "custom fields for characters", name: null },
        summary: "Hid the sheet from the public wiki",
        changes: [
          {
            kind: "value",
            field: "showSheetOnWiki",
            label: "Sheet on the public wiki",
            summary: "Hid the sheet from the public wiki",
            before: "Shown",
            after: "Hidden",
          },
        ],
      });
    });

    it("says a custom type's sheet was shown on the public wiki again", () => {
      expect(
        describeEntry(
          update(
            "ItemType",
            { name: "Creatures", fieldSchema: [], showSheetOnWiki: false },
            { name: "Creatures", fieldSchema: [], showSheetOnWiki: true },
          ),
          noContext,
        ).summary,
      ).toBe("Showed the sheet on the public wiki");
    });

    it("says a type was marked as characters", () => {
      expect(
        describeEntry(
          update(
            "ItemType",
            { name: "Droids", actsAsCharacter: false },
            { name: "Droids", actsAsCharacter: true },
          ),
          noContext,
        ).summary,
      ).toBe("Marked the type as characters");
    });

    it("reports nothing for entries written before the switch existed", () => {
      expect(
        describeEntry(
          update(
            "ItemType",
            { name: "Creatures", color: "#dc2626" },
            { name: "Creatures", color: "#d97706", showSheetOnWiki: true },
          ),
          noContext,
        ).changes.map((change) => change.label),
      ).toEqual(["Color"]);
    });
  });

  describe("reorders", () => {
    it("reports a scene reorder within a work", () => {
      expect(
        describeEntry(
          update(
            "WorkOutline",
            { title: "Book One", chapters: ["Arrival (Dock / Gate)", "Siege"] },
            { title: "Book One", chapters: ["Arrival (Gate / Dock)", "Siege"] },
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "work", name: "Book One" },
        summary: "Reordered the scenes of Book One",
        changes: [
          {
            kind: "order",
            field: "chapters",
            label: "Chapters",
            summary: "Reordered the scenes of Book One",
            before: ["Arrival (Dock / Gate)", "Siege"],
            after: ["Arrival (Gate / Dock)", "Siege"],
          },
        ],
      });
    });

    it("reports a chapter reorder within a work", () => {
      expect(
        describeEntry(
          update(
            "WorkOutline",
            { title: "Book One", chapters: ["Arrival (Dock)", "Siege"] },
            { title: "Book One", chapters: ["Siege", "Arrival (Dock)"] },
          ),
          noContext,
        ).summary,
      ).toBe("Reordered the chapters of Book One");
    });

    it("names the parts of a season episodes when they are reordered", () => {
      expect(
        describeEntry(
          {
            ...update(
              "WorkOutline",
              { title: "Season One", chapters: ["Pilot", "Finale"] },
              { title: "Season One", chapters: ["Finale", "Pilot"] },
            ),
            targetId: "work-1",
          },
          { ...noContext, formats: new Map([["work-1", "TV_SEASON"]]) },
        ),
      ).toEqual({
        record: { kind: "work", name: "Season One" },
        summary: "Reordered the episodes of Season One",
        changes: [
          {
            kind: "order",
            field: "chapters",
            label: "Episodes",
            summary: "Reordered the episodes of Season One",
            before: ["Pilot", "Finale"],
            after: ["Finale", "Pilot"],
          },
        ],
      });
    });

    it("reports a lore category reorder", () => {
      expect(
        describeEntry(
          update(
            "LoreCategoryOrder",
            { name: "Lore category order", categories: ["History", "Magic"] },
            { name: "Lore category order", categories: ["Magic", "History"] },
          ),
          noContext,
        ).summary,
      ).toBe("Reordered lore categories");
    });
  });

  describe("parts of a work", () => {
    const season: DescribeContext = {
      ...noContext,
      formats: new Map([
        ["work-1", "TV_SEASON"],
        ["chapter-1", "TV_SEASON"],
        ["chapter-2", "TV_SEASON"],
      ]),
    };

    it("calls a part by its work's word for one", () => {
      expect(
        describeEntry(
          {
            operation: "DELETE",
            targetModel: "Chapter",
            targetId: "chapter-1",
            beforeData: { title: "Pilot", workId: "work-1" },
            afterData: null,
          },
          season,
        ),
      ).toEqual({
        record: { kind: "episode", name: "Pilot" },
        summary: "Deleted episode Pilot",
        changes: [],
      });
    });

    it("calls a part a chapter when its work is gone", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "Chapter",
            targetId: "chapter-1",
            beforeData: null,
            afterData: { title: "Pilot", workId: "work-1" },
          },
          noContext,
        ).summary,
      ).toBe("Created chapter Pilot");
    });

    it("names the part a scene moved to by the work's format", () => {
      expect(
        describeEntry(
          update(
            "Scene",
            { title: "Airlock", chapterId: "chapter-1", chapter: "Pilot" },
            { title: "Airlock", chapterId: "chapter-2", chapter: "Finale" },
          ),
          season,
        ).changes,
      ).toEqual([
        {
          kind: "value",
          field: "chapter",
          label: "Episode",
          summary: "Changed episode from Pilot to Finale",
          before: "Pilot",
          after: "Finale",
        },
      ]);
    });

    it("names the formats a work changed between", () => {
      expect(
        describeEntry(
          update(
            "Work",
            { title: "Season One", format: "NOVEL" },
            { title: "Season One", format: "TV_SEASON" },
          ),
          noContext,
        ).summary,
      ).toBe("Changed format from Novel to TV season");
    });
  });

  describe("undo entries", () => {
    it("lists what an undo of an update put back", () => {
      expect(
        describeEntry(
          {
            operation: "UNDO",
            targetModel: "Entity",
            targetId: "record-1",
            beforeData: { ...ostin, status: "deceased" },
            afterData: ostin,
          },
          noContext,
        ),
      ).toEqual({
        record: { kind: "character", name: "Brother Ostin" },
        summary: "Undid a change to character Brother Ostin",
        changes: [
          {
            kind: "value",
            field: "status",
            label: "Status",
            summary: "Changed status from Deceased to Alive",
            before: "Deceased",
            after: "Alive",
          },
        ],
      });
    });

    it("says an undo removed a created record or restored a deleted one", () => {
      expect(
        describeEntry(
          {
            operation: "UNDO",
            targetModel: "Entity",
            targetId: "record-1",
            beforeData: ostin,
            afterData: null,
          },
          noContext,
        ).summary,
      ).toBe("Undid the creation of character Brother Ostin");
      expect(
        describeEntry(
          {
            operation: "UNDO",
            targetModel: "Entity",
            targetId: "record-1",
            beforeData: null,
            afterData: ostin,
          },
          noContext,
        ).summary,
      ).toBe("Undid the deletion of character Brother Ostin");
    });
  });
  describe("built-in type colors", () => {
    const characterColor = (color: string | null) => ({
      projectId: "cmx3tplpe0000e051aaaaaaaa",
      entityType: "CHARACTER",
      color,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:05:00.000Z",
    });

    it("names the color and its hex value when a type is first given a color", () => {
      expect(
        describeEntry(
          {
            operation: "CREATE",
            targetModel: "BuiltInTypeAppearance",
            targetId: "record-1",
            beforeData: null,
            afterData: characterColor("#ef4444"),
          },
          noContext,
        ),
      ).toEqual({
        record: { kind: "entity type color", name: "Characters" },
        summary: "Set the Characters color to red (#ef4444)",
        changes: [
          {
            kind: "value",
            field: "color",
            label: "Color",
            summary: "Set the Characters color to red (#ef4444)",
            before: null,
            after: "#ef4444",
          },
        ],
      });
    });

    it("describes a change from one color to another", () => {
      expect(
        describeEntry(
          update(
            "BuiltInTypeAppearance",
            characterColor("#3b82f6"),
            characterColor("#14b8a6"),
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "entity type color", name: "Characters" },
        summary: "Changed the Characters color to teal (#14b8a6)",
        changes: [
          {
            kind: "value",
            field: "color",
            label: "Color",
            summary: "Changed the Characters color to teal (#14b8a6)",
            before: "#3b82f6",
            after: "#14b8a6",
          },
        ],
      });
    });

    it("says a cleared color is back to the default look", () => {
      expect(
        describeEntry(
          update(
            "BuiltInTypeAppearance",
            { ...characterColor("#6b7280"), entityType: "ORGANIZATION" },
            { ...characterColor(null), entityType: "ORGANIZATION" },
          ),
          noContext,
        ),
      ).toEqual({
        record: { kind: "entity type color", name: "Organizations" },
        summary: "Reset the Organizations color to the default",
        changes: [
          {
            kind: "value",
            field: "color",
            label: "Color",
            summary: "Reset the Organizations color to the default",
            before: "#6b7280",
            after: null,
          },
        ],
      });
    });

    it("says an undo of a first color choice went back to the default look", () => {
      expect(
        describeEntry(
          {
            operation: "UNDO",
            targetModel: "BuiltInTypeAppearance",
            targetId: "record-1",
            beforeData: {
              ...characterColor("#f97316"),
              entityType: "LOCATION",
            },
            afterData: null,
          },
          noContext,
        ),
      ).toEqual({
        record: { kind: "entity type color", name: "Locations" },
        summary: "Undid a change to the Locations color",
        changes: [
          {
            kind: "value",
            field: "color",
            label: "Color",
            summary: "Reset the Locations color to the default",
            before: "#f97316",
            after: null,
          },
        ],
      });
    });
  });
});
