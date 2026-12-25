/**
 * The world and the people of the local demo (see start.mjs). It fills the
 * empty database, writes a page with one sign-in link for each person, and
 * then answers those links until the demo stops. A link carries a random key,
 * works any number of times, and is answered on this computer only.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { JwtService } from "@nestjs/jwt";
import { createPgAdapter } from "../../src/prisma/pg-adapter";
import { PrismaClient, type User } from "../../generated/prisma/client";

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Run start.mjs instead.`);
  return value;
}

const databaseUrl = setting("DATABASE_URL");
if (!new URL(databaseUrl).pathname.endsWith("_demo")) {
  throw new Error('The demo needs a database whose name ends in "_demo".');
}
const apiUrl = setting("NEXT_PUBLIC_API_URL");
const webUrl = setting("WEB_URL");
const jwtSecret = setting("JWT_SECRET");
const linksFile = setting("DEMO_LINKS_FILE");
const signInPort = Number(setting("DEMO_SIGN_IN_PORT"));

const prisma = new PrismaClient({
  adapter: createPgAdapter({ connectionString: databaseUrl }),
});
const jwt = new JwtService({ secret: jwtSecret });

/** The two cookies that a sign-in sets (AuthService and CookieService). */
async function signIn(user: User) {
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenFamily: randomUUID(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
  const auth = jwt.sign(
    {
      sub: user.id,
      email: user.email,
      roles: user.roles,
      sessionId: session.id,
      tokenFamily: session.tokenFamily,
    },
    { expiresIn: "2h" },
  );
  const signed = `${session.id}:${Date.now()}`;
  const signature = createHmac("sha256", jwtSecret).update(signed);
  return { auth, csrf: `${signed}:${signature.digest("hex")}` };
}

async function addPerson(name: string): Promise<User> {
  const username = name.toLowerCase().replace(" ", "-");
  return prisma.user.create({
    data: {
      name,
      username,
      email: `${username}@example.com`,
      emailVerified: true,
      profile: { create: {} },
      preferences: { create: {} },
    },
  });
}

/** Sends one change to the API as `user`, so history and search have it. */
async function changesBy(user: User) {
  const cookies = await signIn(user);
  return async function send<T>(
    method: "POST" | "PATCH",
    path: string,
    body: unknown,
  ): Promise<T> {
    const response = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Cookie: `auth_token=${cookies.auth}; csrf_token=${encodeURIComponent(cookies.csrf)}`,
        "x-csrf-token": cookies.csrf,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(
        `${method} ${path} answered ${response.status}: ${await response.text()}`,
      );
    }
    return (await response.json()) as T;
  };
}

const SECRET_SECTION = "saltwiresecretsection001";

async function addWorld(owner: User, coAuthor: User, reader: User) {
  const send = await changesBy(owner);
  const { id: projectId, slug } = await send<{ id: string; slug: string }>(
    "POST",
    "/projects",
    {
      name: "Saltwire",
      description:
        "A role-playing game about a drowned coast where the radio towers still talk to each other.",
      kind: "VIDEO_GAME",
    },
  );
  const world = `/projects/${slug}`;
  await prisma.worldMember.createMany({
    data: [
      {
        projectId,
        userId: coAuthor.id,
        role: "AUTHOR",
        isAdmin: true,
        grandfathered: true,
        invitedById: owner.id,
      },
      {
        projectId,
        userId: reader.id,
        role: "PLAYER",
        grandfathered: true,
        invitedById: owner.id,
      },
    ],
  });

  await send("POST", `${world}/entities`, {
    type: "LOCATION",
    name: "Tower Nine",
    summary: "The last radio tower on the coast that still has power.",
    description:
      "Tower Nine stands ankle-deep in seawater at high tide. The stairs are rusted through on the third floor, so visitors climb a rope ladder that [[Ilsa Marrow]] pulls up at night.",
  });
  await send("POST", `${world}/entities`, {
    type: "CHARACTER",
    name: "Ilsa Marrow",
    summary: "The keeper of Tower Nine, and the first person the player meets.",
    description: [
      "Ilsa Marrow has kept the lamps of [[Tower Nine]] burning for eleven years. She trades batteries for news and never asks where the batteries came from.",
      `<!-- loreum:section ${SECRET_SECTION} -->`,
      "She walks with a limp and blames a fall from the ladder.",
    ].join("\n\n"),
    sections: [
      {
        id: SECRET_SECTION,
        field: "description",
        body: "Ilsa sent the false signal that sank the evacuation fleet. She has told nobody.",
      },
    ],
  });
  await send("POST", `${world}/lore`, {
    title: "The Long Static",
    content:
      "For nine days after the flood, every radio on the coast played the same hiss. People still turn their sets off on the ninth day of each month.",
  });

  const work = await send<{ slug: string }>(
    "POST",
    `${world}/storyboard/works`,
    {
      title: "Saltwire: Act One",
      synopsis: "The player reaches the coast and learns who runs the towers.",
      chronologicalOrder: 1,
      releaseOrder: 1,
    },
  );
  const chapter = await send<{ id: string }>(
    "POST",
    `${world}/storyboard/works/${work.slug}/chapters`,
    { title: "Landfall", sequenceNumber: 1 },
  );
  const scenes = [
    {
      title: "The rope ladder",
      description: "The player asks to be let into the tower.",
      content: [
        "The tide is out when you reach [[Tower Nine]]. A rope ladder hangs from the third floor, just too high to reach.",
        '"Say your name," a voice calls down. "Then say what you are carrying."',
        "Your pack holds two batteries, a wet map, and the pistol you took from the boat.",
      ].join("\n\n"),
    },
    {
      title: "Batteries for news",
      description: "The player's first trade with Ilsa.",
      content: [
        "[[Ilsa Marrow]] weighs the batteries in her hand as if they were eggs.",
        '"One of these is dead," she says. "I will still take it. What do you want to know?"',
      ].join("\n\n"),
    },
    {
      title: "The ninth day",
      description: "Every radio in the tower switches itself on.",
      content: "",
    },
  ];
  for (const [index, scene] of scenes.entries()) {
    await send("POST", `${world}/storyboard/scenes`, {
      ...scene,
      chapterId: chapter.id,
      sequenceNumber: index + 1,
      draftStatus: "drafting",
    });
  }
  return slug;
}

interface Link {
  user: User;
  role: string;
  key: string;
}

function linksPage(links: Link[]): string {
  const items = links.map(({ user, role, key }) => {
    const url = `http://localhost:${signInPort}/${key}`;
    return `<li><a href="${url}">${user.name}</a>, ${role}<br><code>${url}</code></li>`;
  });
  return `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<title>Loreum demo: sign in</title>
<style>body { font: 18px/1.6 system-ui; max-width: 40rem; margin: 3rem auto; padding: 0 1rem } li { margin: 1rem 0 } code { font-size: 14px }</style>
<h1>Loreum demo</h1>
<p>Each link signs this browser in as that person. To be two people at once, copy the second address into a private window.</p>
<ul>${items.join("")}</ul>
</html>
`;
}

function answerLinks(links: Link[], home: string) {
  const server = createServer((request, response) => {
    const link = links.find(({ key }) => request.url === `/${key}`);
    if (!link || request.method !== "GET") {
      response.writeHead(404).end("No such link");
      return;
    }
    signIn(link.user).then(
      ({ auth, csrf }) => {
        // Cookies belong to a host whatever the port, so the web app and the
        // API on localhost receive these.
        response.writeHead(303, {
          Location: home,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "Set-Cookie": [
            `auth_token=${auth}; Path=/; HttpOnly; SameSite=Lax`,
            `csrf_token=${encodeURIComponent(csrf)}; Path=/; SameSite=Lax`,
          ],
        });
        response.end();
      },
      (error: unknown) => {
        console.error(error);
        response.writeHead(500).end("The sign-in failed. See people.log.");
      },
    );
  });
  return new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(signInPort, "127.0.0.1", done);
  });
}

async function main() {
  const owner = await addPerson("Robin Hale");
  // While payments are off, only this plan can invite co-authors.
  await prisma.complimentaryPlan.create({
    data: { userId: owner.id, plan: "TEAM", seats: 3 },
  });
  const coAuthor = await addPerson("Sam Okoro");
  const reader = await addPerson("Alex Winter");
  const slug = await addWorld(owner, coAuthor, reader);

  const key = () => randomBytes(24).toString("base64url");
  const links = [
    { user: owner, role: "who owns the world", key: key() },
    { user: coAuthor, role: "who writes it too", key: key() },
    { user: reader, role: "who can only read it", key: key() },
  ];
  await answerLinks(links, `${webUrl}/projects/${slug}`);
  // Renamed into place, because start.mjs waits for the file to appear.
  const unfinished = `${linksFile}.new`;
  writeFileSync(unfinished, linksPage(links), { mode: 0o600 });
  renameSync(unfinished, linksFile);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
