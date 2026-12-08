/**
 * The evaluation world, "The Saltmarch", and the code that resets the eval
 * database and seeds it.
 *
 * The seed goes through the running API's REST endpoints, so it exercises the
 * same services as the app and works unchanged against any branch whose MCP
 * tools differ. Only the user, session, and table reset use Prisma directly.
 */
import * as crypto from "crypto";
import { JwtService } from "@nestjs/jwt";
import { createPgAdapter } from "../../src/prisma/pg-adapter";
import { PrismaClient } from "../../generated/prisma/client";
import { assertEvalDatabaseName, databaseNameFromUrl } from "./config";

export const PROJECT_NAME = "The Saltmarch";

/** The charter's text as seeded; the typo task expects "recieve" fixed. */
export const CHARTER_CONTENT = [
  "The [[Lantern Guild]] was chartered in 912 AT to keep the beacons of the Saltmarch coast burning.",
  "",
  "Every keeper shall recieve a lantern, a ledger, and a seat in the guildhall at [[Greywater]]. The chief archivist, presently [[Maelis Thorne]], keeps the ledgers and decides who may read them.",
  "",
  "No keeper shall recieve payment from the smugglers who work the marsh channels.",
].join("\n");

export const CHARTER_CONTENT_FIXED = CHARTER_CONTENT.replaceAll(
  "recieve",
  "receive",
);

/** Database ids of the seeded records the task checks refer to, by name. */
export interface SeededWorld {
  projectId: string;
  projectSlug: string;
  apiKey: string;
  entities: Record<string, string>;
  events: Record<string, string>;
  eras: Record<string, string>;
  tags: Record<string, string>;
  relationships: Record<string, string>;
  lore: Record<string, string>;
  works: Record<string, string>;
  chapters: Record<string, string>;
  plotlines: Record<string, string>;
  plotPoints: Record<string, string>;
  /** Sends a REST request as the world's owner, for a task's setup. */
  send: <T>(method: string, path: string, body?: unknown) => Promise<T>;
}

export function createPrisma(databaseUrl: string): PrismaClient {
  assertEvalDatabaseName(databaseNameFromUrl(databaseUrl));
  return new PrismaClient({
    adapter: createPgAdapter({ connectionString: databaseUrl }),
  });
}

/** Empties every table except the migration history. */
export async function resetDatabase(
  prisma: PrismaClient,
  databaseUrl: string,
): Promise<void> {
  assertEvalDatabaseName(databaseNameFromUrl(databaseUrl));
  const [current] = await prisma.$queryRawUnsafe<{ db: string }[]>(
    "SELECT current_database() AS db",
  );
  // Checks the server's answer too, in case the URL and connection disagree.
  assertEvalDatabaseName(current?.db ?? "");
  await prisma.$executeRawUnsafe(`
    DO $$ DECLARE r RECORD;
    BEGIN
      FOR r IN (
        SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename != '_prisma_migrations'
      ) LOOP
        EXECUTE 'TRUNCATE TABLE "' || r.tablename || '" CASCADE';
      END LOOP;
    END $$;
  `);
}

/** A cookie-authenticated REST client for the seed user. */
class RestClient {
  constructor(
    private apiUrl: string,
    private cookie: string,
    private csrfToken: string,
  ) {}

  async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.apiUrl}/v1${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Cookie: this.cookie,
        "X-CSRF-Token": this.csrfToken,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Seed ${method} ${path} failed: ${res.status} ${text}`);
    }
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

async function createSeedUser(prisma: PrismaClient, jwtSecret: string) {
  const user = await prisma.user.create({
    data: {
      email: "eval@example.com",
      name: "Eval Author",
      username: "eval-author",
      profile: { create: {} },
      preferences: { create: {} },
    },
  });
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenFamily: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
  // Mirrors CookieService: the JWT cookie plus an HMAC-signed CSRF token.
  const token = new JwtService({ secret: jwtSecret }).sign(
    {
      sub: user.id,
      email: user.email,
      roles: user.roles,
      sessionId: session.id,
      tokenFamily: session.tokenFamily,
    },
    { expiresIn: "2h" },
  );
  const stamp = Date.now().toString();
  const csrf = `${session.id}:${stamp}:${crypto
    .createHmac("sha256", jwtSecret)
    .update(`${session.id}:${stamp}`)
    .digest("hex")}`;
  return { cookie: `auth_token=${token}; csrf_token=${csrf}`, csrf };
}

type Created = { id: string; slug?: string };

/** Seeds The Saltmarch through the API at apiUrl. */
export async function seedWorld(
  prisma: PrismaClient,
  apiUrl: string,
  jwtSecret: string,
): Promise<SeededWorld> {
  const { cookie, csrf } = await createSeedUser(prisma, jwtSecret);
  const rest = new RestClient(apiUrl, cookie, csrf);

  const project = await rest.send<Created & { slug: string }>(
    "POST",
    "/projects",
    {
      name: PROJECT_NAME,
      description:
        "A drowned coast of beacon-keepers, smugglers, and old wars.",
    },
  );
  const p = `/projects/${project.slug}`;
  await rest.send("PUT", `${p}/timeline-config`, {
    timelineMode: "custom",
    timelineStart: 900,
    timelineEnd: 1100,
    timelineLabelSuffix: " AT",
  });

  const tags: Record<string, string> = {};
  for (const [name, color] of [
    ["main-cast", "#2563eb"],
    ["unresolved", "#dc2626"],
    ["coastal", "#0891b2"],
  ] as const) {
    tags[name] = (
      await rest.send<Created>("POST", `${p}/tags`, { name, color })
    ).id;
  }

  const entities: Record<string, string> = {};
  const slugs: Record<string, string> = {};
  const entityInputs = [
    {
      type: "CHARACTER",
      name: "Iselde Varn",
      summary: "Captain of the Greywater watch and a survivor of Fort Kestrel.",
      tags: ["main-cast"],
      character: { species: "Human", role: "protagonist" },
    },
    {
      type: "CHARACTER",
      name: "Corin Ashdown",
      summary:
        "A smuggler who runs the marsh channels and sells what he hears.",
      tags: ["main-cast"],
      character: { species: "Human", role: "supporting" },
    },
    {
      type: "CHARACTER",
      name: "Maelis Thorne",
      summary: "Chief archivist of the Lantern Guild.",
      tags: ["main-cast"],
      character: { species: "Human", role: "antagonist" },
    },
    {
      type: "CHARACTER",
      name: "Brother Odo",
      summary:
        "A priest of the drowned faith who hears the watch's confessions.",
      character: { species: "Human", role: "minor" },
    },
    {
      type: "CHARACTER",
      name: "Tavish Rook",
      summary: "A sellsword who fought on both sides at Fort Kestrel.",
      tags: ["main-cast", "unresolved"],
      character: { species: "Human", role: "supporting" },
    },
    {
      type: "LOCATION",
      name: "Greywater",
      summary: "The largest port on the Saltmarch coast.",
      tags: ["coastal"],
      location: { region: "Southern Reach", condition: "functional" },
    },
    {
      type: "LOCATION",
      name: "Fort Kestrel",
      summary: "A sea fort guarding the northern channel.",
      location: { condition: "ruins" },
    },
    {
      type: "LOCATION",
      name: "The Drowned Abbey",
      summary: "An abbey half sunk in the marsh, burned in 1040 AT.",
      location: { condition: "ruins" },
    },
    {
      type: "ORGANIZATION",
      name: "Lantern Guild",
      summary: "Keepers of the coastal beacons and of the records behind them.",
      organization: { territory: "The Saltmarch coast" },
    },
    {
      type: "ITEM",
      name: "Tidewatch Compass",
      summary: "A brass compass said to point toward the next high tide.",
    },
  ];
  for (const input of entityInputs) {
    const created = await rest.send<Created & { slug: string }>(
      "POST",
      `${p}/entities`,
      input,
    );
    entities[input.name] = created.id;
    slugs[input.name] = created.slug;
  }

  const eras: Record<string, string> = {};
  const eraSlugs: Record<string, string> = {};
  for (const era of [
    {
      name: "Age of Lanterns",
      startDate: 900,
      endDate: 1000,
      color: "#f59e0b",
    },
    { name: "The Long Ebb", startDate: 1000, endDate: 1100, color: "#64748b" },
  ]) {
    const created = await rest.send<Created & { slug: string }>(
      "POST",
      `${p}/timeline/eras`,
      era,
    );
    eras[era.name] = created.id;
    eraSlugs[era.name] = created.slug;
  }

  const events: Record<string, string> = {};
  const eventInputs: {
    name: string;
    year: number;
    era: string;
    entities: string[];
    significance?: string;
  }[] = [
    {
      name: "Founding of the Lantern Guild",
      year: 912,
      era: "Age of Lanterns",
      entities: ["Lantern Guild"],
    },
    {
      name: "The Great Flood",
      year: 968,
      era: "Age of Lanterns",
      entities: ["Greywater"],
      significance: "major",
    },
    {
      name: "Battle of Fort Kestrel",
      year: 1012,
      era: "The Long Ebb",
      entities: ["Iselde Varn", "Tavish Rook", "Fort Kestrel"],
      significance: "major",
    },
    {
      name: "Siege of Greywater",
      year: 1031,
      era: "The Long Ebb",
      entities: ["Greywater", "Iselde Varn"],
    },
    {
      name: "Burning of the Drowned Abbey",
      year: 1040,
      era: "The Long Ebb",
      entities: ["The Drowned Abbey", "Brother Odo"],
    },
    {
      name: "Treaty of Ashdown",
      year: 1045,
      era: "The Long Ebb",
      entities: ["Corin Ashdown", "Lantern Guild"],
    },
    {
      name: "Loss of the Tidewatch Compass",
      year: 1048,
      era: "The Long Ebb",
      entities: ["Tidewatch Compass", "Maelis Thorne"],
    },
    {
      name: "The Silent Winter",
      year: 1062,
      era: "The Long Ebb",
      entities: [],
    },
  ];
  for (const [index, event] of eventInputs.entries()) {
    const created = await rest.send<Created>("POST", `${p}/timeline`, {
      name: event.name,
      date: `${event.year} AT`,
      dateValue: event.year,
      sortOrder: index + 1,
      eraSlug: eraSlugs[event.era],
      entitySlugs: event.entities.map((name) => slugs[name]),
      ...(event.significance && { significance: event.significance }),
    });
    events[event.name] = created.id;
  }

  for (const [name, role] of [
    ["Maelis Thorne", "Archivist"],
    ["Brother Odo", "Chaplain"],
  ] as const) {
    await rest.send("POST", `${p}/entities/${slugs["Lantern Guild"]}/members`, {
      characterSlug: slugs[name],
      role,
    });
  }

  const relationships: Record<string, string> = {};
  for (const [source, label, target] of [
    ["Iselde Varn", "Rival", "Tavish Rook"],
    ["Tavish Rook", "Owes a debt to", "Corin Ashdown"],
    ["Maelis Thorne", "Mentor", "Brother Odo"],
    ["Brother Odo", "Confessor", "Iselde Varn"],
    ["Corin Ashdown", "Informant for", "Iselde Varn"],
  ] as const) {
    const created = await rest.send<Created>("POST", `${p}/relationships`, {
      sourceEntitySlug: slugs[source],
      targetEntitySlug: slugs[target],
      label,
    });
    relationships[`${source} ${label} ${target}`] = created.id;
  }

  const lore: Record<string, string> = {};
  for (const article of [
    {
      title: "The Lantern Guild Charter",
      category: "Institutions",
      content: CHARTER_CONTENT,
      entitySlugs: [slugs["Lantern Guild"], slugs["Maelis Thorne"]],
    },
    {
      title: "Tides of Greywater",
      category: "Geography",
      content:
        "Twice a day the sea floods the lower streets of [[Greywater]]. Since [[The Great Flood]] the city has built upward, and the old quays are now cellars.",
      entitySlugs: [slugs["Greywater"]],
    },
  ]) {
    lore[article.title] = (
      await rest.send<Created>("POST", `${p}/lore`, article)
    ).id;
  }

  const works: Record<string, string> = {};
  const work = await rest.send<Created & { slug: string }>(
    "POST",
    `${p}/storyboard/works`,
    {
      title: "The Ebbing Crown",
      chronologicalOrder: 1,
      releaseOrder: 1,
      status: "drafting",
      synopsis:
        "Iselde Varn uncovers what the Lantern Guild hid after Fort Kestrel.",
    },
  );
  works["The Ebbing Crown"] = work.id;

  const chapters: Record<string, string> = {};
  const chapterInputs = [
    {
      title: "Salt and Smoke",
      scenes: [
        {
          title: "Arrival at Greywater",
          povCharacterSlug: slugs["Iselde Varn"],
          locationSlug: slugs["Greywater"],
        },
        {
          title: "The Guildhall",
          characterSlugs: [slugs["Iselde Varn"], slugs["Maelis Thorne"]],
          locationSlug: slugs["Greywater"],
        },
      ],
    },
    {
      title: "The Abbey",
      scenes: [
        {
          title: "Into the Drowned Abbey",
          characterSlugs: [slugs["Brother Odo"], slugs["Corin Ashdown"]],
          locationSlug: slugs["The Drowned Abbey"],
        },
      ],
    },
  ];
  for (const [index, chapter] of chapterInputs.entries()) {
    const created = await rest.send<Created>(
      "POST",
      `${p}/storyboard/works/${work.slug}/chapters`,
      { title: chapter.title, sequenceNumber: index + 1 },
    );
    chapters[chapter.title] = created.id;
    for (const [sceneIndex, scene] of chapter.scenes.entries()) {
      await rest.send("POST", `${p}/storyboard/scenes`, {
        chapterId: created.id,
        sequenceNumber: sceneIndex + 1,
        ...scene,
      });
    }
  }

  const plotlines: Record<string, string> = {};
  const plotPoints: Record<string, string> = {};
  const plotline = await rest.send<Created & { slug: string }>(
    "POST",
    `${p}/storyboard/plotlines`,
    {
      name: "Iselde's Reckoning",
      description: "Iselde's path from loyal captain to the Guild's accuser.",
    },
  );
  plotlines["Iselde's Reckoning"] = plotline.id;
  for (const [index, point] of [
    {
      title: "Iselde survives Fort Kestrel",
      timelineEventId: events["Battle of Fort Kestrel"],
    },
    { title: "Iselde takes command of the watch" },
  ].entries()) {
    plotPoints[point.title] = (
      await rest.send<Created>(
        "POST",
        `${p}/storyboard/plotlines/${plotline.slug}/points`,
        { ...point, sequenceNumber: index + 1 },
      )
    ).id;
  }

  const key = await rest.send<{ key: string }>("POST", `${p}/api-keys`, {
    name: "mcp-eval",
    permissions: "READ_WRITE",
  });

  return {
    projectId: project.id,
    projectSlug: project.slug,
    apiKey: key.key,
    entities,
    events,
    eras,
    tags,
    relationships,
    lore,
    works,
    chapters,
    plotlines,
    plotPoints,
    send: (method, path, body) => rest.send(method, `${p}${path}`, body),
  };
}
