import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { readdirSync, readFileSync } from "fs";
import path from "path";
import pg from "pg";
import { assertTestDatabase, databaseNameFromUrl } from "../test/db-guard";

/*
 * Runs the migration history up to the organization member migrations
 * against a scratch database holding organization members and history
 * recorded before the upgrade, then applies them, to check that every member
 * becomes one membership and that the history still describes the same rows.
 */

const FIRST = "20261215000200_org_members_to_relationships";
const MIGRATIONS = [
  FIRST,
  "20261215000300_history_membership_snapshots",
  "20261215000400_drop_org_members",
];
const migrationsDir = path.resolve(__dirname, "../../prisma/migrations");

function migrationSql(name: string): string {
  return readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8");
}

function withDatabase(url: string, database: string): string {
  return url.replace(/\/([^/?]+)(\?|$)/, `/${database}$2`);
}

const LONG_ROLE =
  "Chancellor of the Alliance to Restore the Republic, founder of the Rebellion, and keeper of the Alliance's charter";

// Membership ids: 'orgm_' || md5('<characterId>:<organizationId>').
const LEIA_ALLIANCE = "orgm_fee86198eab2d50691815786170b2554";
const HAN_ALLIANCE = "orgm_b8a43a41dbed2f4ac51c92626033cd64";
const MON_ALLIANCE = "orgm_51017a53342ff7bcd6702cb9a024cd9a";
const LUKE_ALLIANCE = "orgm_9595e6d2cedb55eaade25668bca15fe7";
const VADER_EMPIRE = "orgm_2e1bdda811e795adbf44b433111614d9";
const DOOKU_SEPARATISTS = "orgm_dcb14c7c14e504494aac4b2f0efe755e";
const GRIEVOUS_SEPARATISTS = "orgm_2ef9cbc71022292d0ebbd0abb3e25e32";
const BIGGS_ALLIANCE = "orgm_4ee59969d235eca0cbab0a9a6b59654e";
const WEDGE_ALLIANCE = "orgm_53954beaf5033c64e1d346cffdb91478";
const ACKBAR_ALLIANCE = "orgm_ff5f6889485a44251c2d89b169b67c0f";
const NUTE_SEPARATISTS = "orgm_91c1f3b0dae406bb6ca3b49b5f8355d6";

const NO_BOUNDS = {
  startEventId: null,
  startDate: null,
  startDateValue: null,
  startDetachedEventId: null,
  endEventId: null,
  endDate: null,
  endDateValue: null,
  endDetachedEventId: null,
};

/** A membership row as a snapshot holds it after the migration. */
function membershipRow(
  id: string,
  characterId: string,
  organizationId: string,
  label: string,
  createdAt: string,
) {
  return {
    id,
    projectId: "p1",
    sourceEntityId: characterId,
    targetEntityId: organizationId,
    label,
    description: null,
    metadata: null,
    kind: "membership",
    targetLabel: "Has member",
    ...NO_BOUNDS,
    createdAt,
  };
}

const ORG_CREATE_VIEW = { name: "Jedi Order", members: [] };

describe("organization member migrations", () => {
  const testUrl = process.env.DATABASE_URL!;
  const base = databaseNameFromUrl(testUrl)!.replace(/_test$/, "");
  const scratchDb = `${base}_org_members_migration_test`;
  const adminUrl = withDatabase(testUrl, "postgres");
  let client: pg.Client | undefined;
  let viewsBefore: unknown[];

  async function admin(sql: string) {
    const adminClient = new pg.Client({ connectionString: adminUrl });
    await adminClient.connect();
    try {
      await adminClient.query(sql);
    } finally {
      await adminClient.end();
    }
  }

  async function restoreData(id: string): Promise<unknown> {
    const res = await client!.query(
      `SELECT "restoreData" FROM ledger_entries WHERE id = $1`,
      [id],
    );
    return res.rows[0].restoreData;
  }

  async function recordedViews(): Promise<unknown[]> {
    const res = await client!.query(
      `SELECT id, operation, "beforeData", "afterData" FROM ledger_entries ORDER BY id`,
    );
    return res.rows;
  }

  beforeAll(async () => {
    assertTestDatabase(withDatabase(testUrl, scratchDb));
    await admin(`DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`);
    await admin(`CREATE DATABASE "${scratchDb}"`);
    client = new pg.Client({
      connectionString: withDatabase(testUrl, scratchDb),
    });
    await client.connect();
    const earlier = readdirSync(migrationsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name < FIRST)
      .map((entry) => entry.name)
      .sort();
    for (const name of earlier) await client.query(migrationSql(name));

    // Leia leads the Rebel Alliance and also has a general relationship to
    // it, which stays a separate record. Luke's role is only spaces, Wedge's
    // only a line break, and Ackbar's ends in one. The Jedi Order has no
    // members.
    await client.query(`
      INSERT INTO users (id, email, name, username, "updatedAt")
      VALUES ('u1', 'grace@example.com', 'Grace', 'grace', now());
      INSERT INTO projects (id, name, slug, visibility, "ownerId", "updatedAt")
      VALUES ('p1', 'Galaxy', 'galaxy', 'PUBLIC', 'u1', now());
      INSERT INTO entities (id, "projectId", type, name, slug, "updatedAt")
      VALUES ('leia', 'p1', 'CHARACTER', 'Leia Organa', 'leia-organa', now()),
             ('han', 'p1', 'CHARACTER', 'Han Solo', 'han-solo', now()),
             ('mon', 'p1', 'CHARACTER', 'Mon Mothma', 'mon-mothma', now()),
             ('luke', 'p1', 'CHARACTER', 'Luke Skywalker', 'luke-skywalker', now()),
             ('vader', 'p1', 'CHARACTER', 'Darth Vader', 'darth-vader', now()),
             ('wedge', 'p1', 'CHARACTER', 'Wedge Antilles', 'wedge-antilles', now()),
             ('ackbar', 'p1', 'CHARACTER', 'Gial Ackbar', 'gial-ackbar', now()),
             ('alliance', 'p1', 'ORGANIZATION', 'Rebel Alliance', 'rebel-alliance', now()),
             ('empire', 'p1', 'ORGANIZATION', 'Galactic Empire', 'galactic-empire', now()),
             ('jedi', 'p1', 'ORGANIZATION', 'Jedi Order', 'jedi-order', now());
      INSERT INTO characters ("entityId")
      VALUES ('leia'), ('han'), ('mon'), ('luke'), ('vader'), ('wedge'), ('ackbar');
      INSERT INTO organizations ("entityId")
      VALUES ('alliance'), ('empire'), ('jedi');
      INSERT INTO relationships (id, "projectId", "sourceEntityId", "targetEntityId", label)
      VALUES ('r-founded', 'p1', 'leia', 'alliance', 'Founded');
    `);
    await client.query(
      `
      INSERT INTO org_members ("characterId", "organizationId", role)
      VALUES ('leia', 'alliance', 'Leader'),
             ('han', 'alliance', NULL),
             ('mon', 'alliance', $1),
             ('luke', 'alliance', '   '),
             ('vader', 'empire', '  Sith Lord '),
             ('wedge', 'alliance', $2),
             ('ackbar', 'alliance', $3)
      `,
      [LONG_ROLE, "\n", "Leader\n"],
    );

    // (a) a two-way relationship edit; (b) the same, stored compacted, its
    // label and direction read from the recorded view; (c) the Separatists'
    // delete; (d) Biggs's delete; (e) adding Leia to the Alliance; (f)
    // removing Han from it; (g) the Jedi Order's creation, which has nothing
    // to restore.
    const entries: [
      string,
      string,
      string,
      string,
      string,
      object | null,
      object | null,
    ][] = [
      [
        "l-a",
        "2026-11-01T10:00:00Z",
        "UPDATE",
        "Relationship",
        "r-friend",
        { label: "Friend of", bidirectional: true },
        {
          model: "Relationship",
          targetId: "r-friend",
          rows: {
            relationship: [
              {
                id: "r-friend",
                projectId: "p1",
                sourceEntityId: "leia",
                targetEntityId: "han",
                label: "Friend of",
                description: null,
                metadata: null,
                bidirectional: true,
                createdAt: "2026-10-01T09:00:00.000Z",
              },
            ],
          },
          cascade: {},
          pointers: [],
          labels: { leia: "Leia Organa", han: "Han Solo" },
        },
      ],
      [
        "l-b",
        "2026-11-02T10:00:00Z",
        "UPDATE",
        "Relationship",
        "r-ally",
        {
          label: "Ally of",
          bidirectional: true,
          description: null,
          sourceEntityId: "luke",
          targetEntityId: "han",
        },
        {
          model: "Relationship",
          targetId: "r-ally",
          rows: {
            relationship: [
              {
                id: "r-ally",
                projectId: "p1",
                sourceEntityId: "luke",
                targetEntityId: "han",
                description: "Since Yavin",
                metadata: null,
                createdAt: "2026-10-02T09:00:00.000Z",
              },
            ],
          },
          cascade: {},
          pointers: [],
          labels: { luke: "Luke Skywalker", han: "Han Solo" },
          fromView: { relationship: ["label", "bidirectional"] },
        },
      ],
      [
        "l-c",
        "2026-11-03T10:00:00Z",
        "DELETE",
        "Entity",
        "separatists",
        {
          name: "Separatists",
          members: ["Count Dooku (Head of State)", "General Grievous"],
        },
        {
          model: "Entity",
          targetId: "separatists",
          rows: {
            entity: [
              {
                id: "separatists",
                projectId: "p1",
                type: "ORGANIZATION",
                name: "Separatists",
                slug: "separatists",
              },
            ],
            organization: [{ entityId: "separatists", parentOrgId: null }],
            entityTag: [],
            orgMember: [
              {
                characterId: "dooku",
                organizationId: "separatists",
                role: "Head of State",
              },
              {
                characterId: "grievous",
                organizationId: "separatists",
                role: null,
              },
              {
                characterId: "nute",
                organizationId: "separatists",
                role: "Viceroy\n",
              },
            ],
          },
          cascade: { relationship: [] },
          pointers: [],
          labels: {
            dooku: "Count Dooku",
            grievous: "General Grievous",
            nute: "Nute Gunray",
          },
        },
      ],
      [
        "l-d",
        "2026-11-04T10:00:00Z",
        "DELETE",
        "Entity",
        "biggs",
        { name: "Biggs Darklighter" },
        {
          model: "Entity",
          targetId: "biggs",
          rows: {
            entity: [
              {
                id: "biggs",
                projectId: "p1",
                type: "CHARACTER",
                name: "Biggs Darklighter",
                slug: "biggs-darklighter",
              },
            ],
            character: [{ entityId: "biggs" }],
          },
          cascade: {
            relationship: [
              {
                id: "r-rival",
                projectId: "p1",
                sourceEntityId: "biggs",
                targetEntityId: "luke",
                label: "Rival of",
                description: null,
                metadata: null,
                bidirectional: false,
                createdAt: "2026-10-03T09:00:00.000Z",
              },
            ],
            orgMember: [
              {
                characterId: "biggs",
                organizationId: "alliance",
                role: "Red Three",
              },
            ],
          },
          pointers: [],
          labels: {
            biggs: "Biggs Darklighter",
            luke: "Luke Skywalker",
            alliance: "Rebel Alliance",
          },
        },
      ],
      [
        "l-e",
        "2026-11-05T10:00:00Z",
        "UPDATE",
        "Entity",
        "alliance",
        { name: "Rebel Alliance", members: [] },
        {
          model: "Entity",
          targetId: "alliance",
          rows: {
            entity: [{ id: "alliance", name: "Rebel Alliance" }],
            orgMember: [],
          },
          cascade: {},
          pointers: [],
          labels: {},
        },
      ],
      [
        "l-f",
        "2026-11-06T10:00:00Z",
        "UPDATE",
        "Entity",
        "alliance",
        {
          name: "Rebel Alliance",
          members: ["Han Solo", "Leia Organa (Leader)"],
        },
        {
          model: "Entity",
          targetId: "alliance",
          rows: {
            entity: [{ id: "alliance", name: "Rebel Alliance" }],
            orgMember: [
              {
                characterId: "leia",
                organizationId: "alliance",
                role: "Leader",
              },
              { characterId: "han", organizationId: "alliance", role: null },
            ],
          },
          cascade: {},
          pointers: [],
          labels: { leia: "Leia Organa", han: "Han Solo" },
        },
      ],
      ["l-g", "2026-11-07T10:00:00Z", "CREATE", "Entity", "jedi", null, null],
    ];
    for (const [
      id,
      createdAt,
      operation,
      model,
      targetId,
      before,
      restore,
    ] of entries) {
      await client.query(
        `INSERT INTO ledger_entries (id, "projectId", "createdAt", operation, "targetModel", "targetId", "beforeData", "afterData", "restoreData", reversible, "actorType", "actorId")
         VALUES ($1, 'p1', $2, $3, $4, $5, $6, $7, $8, true, 'user', 'u1')`,
        [
          id,
          createdAt,
          operation,
          model,
          targetId,
          before && JSON.stringify(before),
          operation === "CREATE" ? JSON.stringify(ORG_CREATE_VIEW) : null,
          restore && JSON.stringify(restore),
        ],
      );
    }
    viewsBefore = await recordedViews();

    for (const name of MIGRATIONS) await client.query(migrationSql(name));
  }, 120_000);

  afterAll(async () => {
    await client?.end();
    await admin(`DROP DATABASE IF EXISTS "${scratchDb}" WITH (FORCE)`);
  }, 120_000);

  it("copies each member into a membership labeled with the role as typed", async () => {
    const res = await client!.query(
      `SELECT id, "projectId", "sourceEntityId", "targetEntityId", label,
              "targetLabel", kind::text AS kind, description, metadata,
              "startEventId", "startDate", "startDateValue", "startDetachedEventId",
              "endEventId", "endDate", "endDateValue", "endDetachedEventId"
       FROM relationships ORDER BY id`,
    );
    const membership = (
      id: string,
      characterId: string,
      organizationId: string,
      label: string,
    ) => ({
      id,
      projectId: "p1",
      sourceEntityId: characterId,
      targetEntityId: organizationId,
      label,
      targetLabel: "Has member",
      kind: "membership",
      description: null,
      metadata: null,
      ...NO_BOUNDS,
    });
    expect(res.rows).toEqual([
      membership(VADER_EMPIRE, "vader", "empire", "Sith Lord"),
      membership(MON_ALLIANCE, "mon", "alliance", LONG_ROLE),
      membership(WEDGE_ALLIANCE, "wedge", "alliance", "Member of"),
      membership(LUKE_ALLIANCE, "luke", "alliance", "Member of"),
      membership(HAN_ALLIANCE, "han", "alliance", "Member of"),
      membership(LEIA_ALLIANCE, "leia", "alliance", "Leader"),
      membership(ACKBAR_ALLIANCE, "ackbar", "alliance", "Leader"),
      {
        id: "r-founded",
        projectId: "p1",
        sourceEntityId: "leia",
        targetEntityId: "alliance",
        label: "Founded",
        targetLabel: null,
        kind: "general",
        description: null,
        metadata: null,
        ...NO_BOUNDS,
      },
    ]);
  });

  it("keeps a role longer than a label may now be, in full", async () => {
    const res = await client!.query(
      `SELECT label FROM relationships WHERE id = $1`,
      [MON_ALLIANCE],
    );
    expect(LONG_ROLE.length).toBeGreaterThan(100);
    expect(res.rows).toEqual([{ label: LONG_ROLE }]);
  });

  it("rewrites two-way relationship rows in history to the same label on both sides", async () => {
    expect(await restoreData("l-a")).toEqual({
      model: "Relationship",
      targetId: "r-friend",
      rows: {
        relationship: [
          {
            id: "r-friend",
            projectId: "p1",
            sourceEntityId: "leia",
            targetEntityId: "han",
            label: "Friend of",
            description: null,
            metadata: null,
            kind: "general",
            targetLabel: "Friend of",
            ...NO_BOUNDS,
            createdAt: "2026-10-01T09:00:00.000Z",
          },
        ],
      },
      cascade: {},
      pointers: [],
      labels: { leia: "Leia Organa", han: "Han Solo" },
    });
    expect(await restoreData("l-b")).toEqual({
      model: "Relationship",
      targetId: "r-ally",
      rows: {
        relationship: [
          {
            id: "r-ally",
            projectId: "p1",
            sourceEntityId: "luke",
            targetEntityId: "han",
            description: "Since Yavin",
            metadata: null,
            kind: "general",
            targetLabel: "Ally of",
            ...NO_BOUNDS,
            createdAt: "2026-10-02T09:00:00.000Z",
          },
        ],
      },
      cascade: {},
      pointers: [],
      labels: { luke: "Luke Skywalker", han: "Han Solo" },
      fromView: { relationship: ["label"] },
    });
  });

  it("rewrites deleted organizations' and characters' members into deleted memberships", async () => {
    expect(await restoreData("l-c")).toEqual({
      model: "Entity",
      targetId: "separatists",
      rows: {
        entity: [
          {
            id: "separatists",
            projectId: "p1",
            type: "ORGANIZATION",
            name: "Separatists",
            slug: "separatists",
          },
        ],
        organization: [{ entityId: "separatists", parentOrgId: null }],
        entityTag: [],
      },
      cascade: {
        relationship: [
          membershipRow(
            DOOKU_SEPARATISTS,
            "dooku",
            "separatists",
            "Head of State",
            "2026-11-03T10:00:00.000Z",
          ),
          membershipRow(
            GRIEVOUS_SEPARATISTS,
            "grievous",
            "separatists",
            "Member of",
            "2026-11-03T10:00:00.000Z",
          ),
          membershipRow(
            NUTE_SEPARATISTS,
            "nute",
            "separatists",
            "Viceroy",
            "2026-11-03T10:00:00.000Z",
          ),
        ],
      },
      pointers: [],
      labels: {
        dooku: "Count Dooku",
        grievous: "General Grievous",
        nute: "Nute Gunray",
      },
    });
    expect(await restoreData("l-d")).toEqual({
      model: "Entity",
      targetId: "biggs",
      rows: {
        entity: [
          {
            id: "biggs",
            projectId: "p1",
            type: "CHARACTER",
            name: "Biggs Darklighter",
            slug: "biggs-darklighter",
          },
        ],
        character: [{ entityId: "biggs" }],
      },
      cascade: {
        relationship: [
          {
            id: "r-rival",
            projectId: "p1",
            sourceEntityId: "biggs",
            targetEntityId: "luke",
            label: "Rival of",
            description: null,
            metadata: null,
            kind: "general",
            targetLabel: null,
            ...NO_BOUNDS,
            createdAt: "2026-10-03T09:00:00.000Z",
          },
          membershipRow(
            BIGGS_ALLIANCE,
            "biggs",
            "alliance",
            "Red Three",
            "2026-11-04T10:00:00.000Z",
          ),
        ],
      },
      pointers: [],
      labels: {
        biggs: "Biggs Darklighter",
        luke: "Luke Skywalker",
        alliance: "Rebel Alliance",
      },
    });
  });

  it("rewrites an organization's member edits into a membership set", async () => {
    expect(await restoreData("l-e")).toEqual({
      model: "Entity",
      targetId: "alliance",
      rows: {
        entity: [{ id: "alliance", name: "Rebel Alliance" }],
        relationship: [],
      },
      cascade: {},
      pointers: [],
      labels: {},
    });
    expect(await restoreData("l-f")).toEqual({
      model: "Entity",
      targetId: "alliance",
      rows: {
        entity: [{ id: "alliance", name: "Rebel Alliance" }],
        relationship: [
          membershipRow(
            LEIA_ALLIANCE,
            "leia",
            "alliance",
            "Leader",
            "2026-11-06T10:00:00.000Z",
          ),
          membershipRow(
            HAN_ALLIANCE,
            "han",
            "alliance",
            "Member of",
            "2026-11-06T10:00:00.000Z",
          ),
        ],
      },
      cascade: {},
      pointers: [],
      labels: { leia: "Leia Organa", han: "Han Solo" },
    });
  });

  it("leaves recorded views and entries without restore data as they were, and adds no history entries", async () => {
    expect(await recordedViews()).toEqual(viewsBefore);
    expect(await restoreData("l-g")).toBeNull();
  });

  it("drops the members table", async () => {
    const res = await client!.query(
      `SELECT to_regclass('org_members') AS members`,
    );
    expect(res.rows).toEqual([{ members: null }]);
  });

  // Last, since it applies the history migration a second time.
  it("leaves history it already rewrote unchanged when it runs again", async () => {
    const allRestoreData = async () =>
      (
        await client!.query(
          `SELECT id, "restoreData" FROM ledger_entries ORDER BY id`,
        )
      ).rows;
    const once = await allRestoreData();

    await client!.query(
      migrationSql("20261215000300_history_membership_snapshots"),
    );

    expect(await allRestoreData()).toEqual(once);
  });
});
