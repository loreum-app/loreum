/**
 * Load-tests writing together against the built API. Run it with
 * ops/test/co-editing-load.sh, which starts the API, Postgres, and Redis in
 * containers of their own and removes them afterwards.
 *
 *   load-test.ts [rooms|together|longest|replace|restart|storm|switch|memory]...
 *
 * Each scenario prints what it measured and then checks that every word that
 * was typed is stored once. LOAD_ROOMS is the number of texts open at once.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { PrismaClient } from "../../generated/prisma/client";
import { blocksOf } from "../../src/test/shared-text";
import { ApiHost, observe, type Observed, spread } from "./observer";
import {
  type Article,
  connectToLoadDatabase,
  denseProse,
  LoadWorlds,
  type Person,
  prose,
} from "./world";
import { until, Writer } from "./writer";

const ROOMS = Number(process.env.LOAD_ROOMS ?? 200);
const ROOMS_PER_WORLD = 10;
const SECONDS = Number(process.env.LOAD_SECONDS ?? 90);
const MEMORY_ROUNDS = Number(process.env.LOAD_MEMORY_ROUNDS ?? 12);

const blue = new ApiHost("api-blue");
const green = new ApiHost("api-green");
/** The process that new requests reach, as the reverse proxy decides. */
let live = blue;
const origin = () => live.origin;

const prisma: PrismaClient = connectToLoadDatabase();
const worlds = new LoadWorlds(prisma);
let readers: { person: Person; paths: string[] }[] = [];
/** Everyone who opened a text in the scenario that runs. */
const opened: Writer[] = [];
let failures = 0;
let tags = 0;

/** What the texts of a usual world are like: mostly short, a few long. */
const lengthOf = (index: number) =>
  index % 10 === 0 ? 40_000 : index % 3 === 0 ? 15_000 : 3_000;

const paragraphs = (count: number, words: string) =>
  Array.from({ length: count }, () => words).join("\n\n");

/** Texts that a form replaces as a whole while they are open. */
const REPLACED: [name: string, body: (letter: string) => string][] = [
  ["3,000 short paragraphs", (letter) => paragraphs(3_000, letter)],
  // Nearly as many as SHARED_DOCUMENT_LIMITS lets be opened.
  ["5,900 short paragraphs", (letter) => paragraphs(5_900, letter)],
  [
    "97,500 characters of dialogue",
    (letter) => paragraphs(3_900, `"${letter}, wait for the tide."`),
  ],
  [
    "a table of 330 rows and 10 columns",
    (letter) => {
      const row = (cell: string) => `|${` ${cell} |`.repeat(10)}`;
      const rows = Array.from({ length: 329 }, () =>
        row(`${letter} salt road`),
      );
      return [row(letter), row("---"), ...rows].join("\n");
    },
  ],
  ["6,500 short paragraphs", (letter) => paragraphs(6_500, letter)],
];

async function prepareReaders(): Promise<void> {
  const owner = await worlds.addPerson();
  const world = await worlds.addWorld(owner, "read-world");
  const article = await worlds.addArticle(world, prose(20_000));
  const root = `/v1/projects/${world}`;
  const paths = [
    root,
    `${root}/lore`,
    `${root}/lore/${article.slug}`,
    `${root}/entities`,
  ];
  // Saves drop what the API keeps about who sees what in a world, so some
  // readers are players of a world that is written in.
  for (let i = 0; i < 30; i++) {
    const person = await worlds.addPerson();
    await worlds.addMember(world, person, i % 2 ? "AUTHOR" : "PLAYER");
    readers.push({ person, paths });
  }
}

/** Texts in worlds of ROOMS_PER_WORLD, with one writer who opened each. */
async function openRooms(count: number): Promise<Writer[]> {
  const writers: Writer[] = [];
  let world = "";
  for (let i = 0; i < count; i++) {
    const person = await worlds.addPerson();
    if (i % ROOMS_PER_WORLD === 0) {
      world = await worlds.addWorld(person, `world-${(tags += 1)}`);
      const player = await worlds.addPerson();
      await worlds.addMember(world, player, "PLAYER");
      const root = `/v1/projects/${world}`;
      readers.push({
        person: player,
        paths: [`${root}/lore`, `${root}/entities`],
      });
    } else {
      await worlds.addMember(world, person, "AUTHOR");
    }
    writers.push(await addWriter(person, world, prose(lengthOf(i))));
  }
  await inGroups(writers, 20, (writer) => writer.open());
  return writers;
}

function writerOf(person: Person, article: Article): Writer {
  const writer = new Writer(person, article, origin, `t${(tags += 1)}`);
  opened.push(writer);
  return writer;
}

async function addWriter(
  person: Person,
  world: string,
  content: string,
): Promise<Writer> {
  return writerOf(person, await worlds.addArticle(world, content));
}

/** People who write in one text. */
async function openTogether(count: number, content: string): Promise<Writer[]> {
  const owner = await worlds.addPerson();
  const world = await worlds.addWorld(owner, `world-${(tags += 1)}`);
  const first = await addWriter(owner, world, content);
  const writers = [first];
  while (writers.length < count) {
    writers.push(await joinText(first.article));
  }
  await Promise.all(writers.map((writer) => writer.open()));
  return writers;
}

async function joinText(article: Article): Promise<Writer> {
  const person = await worlds.addPerson();
  await worlds.addMember(article.world, person, "AUTHOR");
  return writerOf(person, article);
}

async function inGroups<T>(
  items: T[],
  size: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  for (let at = 0; at < items.length; at += size) {
    await Promise.all(items.slice(at, at + size).map(run));
  }
}

const end = (seconds = SECONDS) => performance.now() + seconds * 1_000;

const write = (writers: Writer[], until = end()) =>
  Promise.all(writers.map((writer) => writer.writeUntil(until)));

/** Prints a scenario, and checks the stored texts against what was typed. */
async function report(
  name: string,
  writers: Writer[],
  { longestPauseMs, busy, highestRssMb, requests }: Observed,
  more: Record<string, unknown> = {},
): Promise<void> {
  const all = (pick: (writer: Writer) => (number | string)[]) =>
    writers.flatMap(pick);
  const texts = await checkTexts(writers);
  if (texts.missing || texts.repeated || texts.different || texts.unsaved) {
    failures += 1;
  }
  console.log(
    `\n## ${name}\n${JSON.stringify(
      {
        ...more,
        "ms from the last key to saved (median / 95% / longest)": spread(
          writers.flatMap((writer) => writer.times.afterLastKey),
        ),
        "age in ms of the oldest word when it was saved": spread(
          writers.flatMap((writer) => writer.times.oldestUnsaved),
        ),
        "ms to be back in sync": spread(
          writers.flatMap((writer) => writer.times.reconnected),
        ),
        "longest pause of the API in ms": Math.round(longestPauseMs),
        "how busy its event loop was in % (median / 95% / longest)": spread(
          busy.map((share) => share * 100),
        ),
        "highest memory in MB": Math.round(highestRssMb),
        "ms of ordinary requests": spread(requests.ms),
        "requests answered": requests.ms.length,
        "requests that failed": requests.failed,
        "close codes": countOf(all((writer) => writer.closeCodes)),
        "refused tickets": countOf(all((writer) => writer.refusedTickets)),
        "unsaved notices": countOf(all((writer) => writer.unsavedNotices)),
        texts,
        "logged by blue": countOf(await logOf(blue)),
        "logged by green": countOf(await logOf(green)),
      },
      null,
      2,
    )}`,
  );
}

function countOf(values: (number | string)[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}

/** The warnings and errors logged since the last call, without what varies. */
async function logOf(host: ApiHost): Promise<string[]> {
  const lines = (await host.control("/log").catch(() => [])) as string[];
  return lines.map((line) =>
    line
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\[[0-9;]*m/g, "")
      .replace(/^.*?(LOG|WARN|ERROR)/, "$1")
      .replace(/ \+?\d+ms| (client|ip)=\S+/g, "")
      .replace(/\bc[a-z0-9]{24}\b/g, "<id>")
      .slice(0, 200),
  );
}

/** Compares the stored texts with the words that their writers typed. */
async function checkTexts(writers: Writer[]) {
  const counts = {
    typed: 0,
    missing: 0,
    repeated: 0,
    different: 0,
    unsaved: 0,
  };
  for (const writer of writers) {
    const { content } = await prisma.loreArticle.findUniqueOrThrow({
      where: { id: writer.article.id },
    });
    const stored = [
      ...content.matchAll(new RegExp(`\\b${writer.tag}n(\\d+)\\b`, "g")),
    ].map(([, number]) => Number(number));
    const once = new Set(stored);
    counts.typed += writer.words;
    counts.missing += writer.words - once.size;
    counts.repeated += stored.length - once.size;
  }
  const byText = new Map<string, Set<string>>();
  for (const writer of writers) {
    if (!writer.synced) continue;
    const seen = byText.get(writer.article.id) ?? new Set();
    byText.set(
      writer.article.id,
      seen.add(blocksOf(writer.document).join("\n")),
    );
  }
  for (const seen of byText.values()) if (seen.size > 1) counts.different += 1;
  counts.unsaved = await prisma.textDocument.count({
    where: {
      targetId: { in: [...byText.keys()] },
      unsavedState: { not: null },
    },
  });
  return counts;
}

async function close(writers: Writer[]): Promise<void> {
  for (const writer of writers) writer.leave();
  await until(
    async () => (await live.rooms()) === 0,
    60_000,
    "the rooms close",
    // The health route has the usual rate limit.
    1_000,
  );
}

const allSaved = (writers: Writer[]) =>
  Promise.all(writers.map((writer) => writer.untilSaved()));

// ── The scenarios ──

const scenarios: Record<string, () => Promise<void>> = {
  async rooms() {
    const opening = performance.now();
    const writers = await openRooms(ROOMS);
    const openedMs = Math.round(performance.now() - opening);
    const seen = await observe(live, readers, () => write(writers));
    await report(`${ROOMS} texts with one writer each`, writers, seen, {
      "ms to make and open them": openedMs,
    });
    await close(writers);
  },

  async together() {
    const writers = await openTogether(10, prose(20_000));
    const seen = await observe(live, readers, () => write(writers));
    await report("10 people in one text", writers, seen);
    await close(writers);
  },

  async longest() {
    for (const [name, content] of [
      ["prose", prose(97_000)],
      ["dense formatting", denseProse(97_000)],
    ] as const) {
      const writers = await openTogether(2, content);
      const seen = await observe(live, readers, () => write(writers));
      await report(`97,000 characters of ${name}, 2 writers`, writers, seen);
      await close(writers);
    }
  },

  async replace() {
    for (const [name, body] of REPLACED) {
      const lines = (letter: string) => `${letter}\n\n${body(letter)}`;
      const owner = await worlds.addPerson();
      const world = await worlds.addWorld(owner, `world-${(tags += 1)}`);
      const writer = await addWriter(owner, world, lines("a"));
      const refused = await fetch(
        `${origin()}/v1/projects/${world}/collab/tickets`,
        {
          method: "POST",
          headers: { ...owner.headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "LoreArticle",
            id: writer.article.id,
            field: "content",
            schemaVersion: 1,
          }),
        },
      );
      if (refused.status !== 201) {
        console.log(
          `\n## ${name}\nNot opened: ${refused.status} ${await refused.text()}`,
        );
        continue;
      }
      await writer.open();
      const seen = await observe(live, readers, async () => {
        const startedAt = performance.now();
        const res = await fetch(
          `${origin()}/v1/projects/${world}/lore/${writer.article.slug}`,
          {
            method: "PATCH",
            headers: { ...owner.headers, "Content-Type": "application/json" },
            body: JSON.stringify({ content: lines("b") }),
          },
        );
        const answeredMs = performance.now() - startedAt;
        if (!res.ok)
          throw new Error(`PATCH: ${res.status} ${await res.text()}`);
        await until(
          () => blocksOf(writer.document)[0] === "b",
          120_000,
          "the new text arrives",
        );
        const arrivedMs = performance.now() - startedAt;
        await writer.type(3);
        const typedAt = performance.now();
        await writer.untilSaved();
        return {
          "ms until the form was answered": Math.round(answeredMs),
          "ms until the writer had the new text": Math.round(arrivedMs),
          "ms from the last key to saved": Math.round(
            performance.now() - typedAt,
          ),
        };
      });
      await report(
        `Replacing ${name} in an open text`,
        [writer],
        seen,
        seen.result,
      );
      await close([writer]);
    }
  },

  async restart() {
    const writers = await openRooms(ROOMS);
    const seen = await observe(live, readers, async () => {
      const typing = Promise.all(writers.map((writer) => writer.type(20)));
      await sleep(5_000);
      const stopped = (await live.control("/stop")) as { ms: number };
      const startedAt = performance.now();
      await live.startAndWait();
      const readyMs = performance.now() - startedAt;
      await until(
        () => writers.every((writer) => writer.synced),
        180_000,
        "everyone is back",
      );
      const backMs = performance.now() - startedAt - readyMs;
      await typing;
      await allSaved(writers);
      return {
        "how it stopped": stopped,
        "ms until the API was ready again": Math.round(readyMs),
        "ms from then until all were back": Math.round(backMs),
      };
    });
    await report(
      `A restart with ${ROOMS} open texts`,
      writers,
      seen,
      seen.result,
    );
    await close(writers);
  },

  async storm() {
    const writers = await openRooms(ROOMS);
    const seen = await observe(live, readers, async () => {
      const typing = Promise.all(writers.map((writer) => writer.type(20)));
      await sleep(5_000);
      const startedAt = performance.now();
      for (const writer of writers) writer.cut();
      await until(
        () => writers.every((writer) => writer.times.reconnected.length > 0),
        180_000,
        "everyone is back",
      );
      const backMs = performance.now() - startedAt;
      await typing;
      await allSaved(writers);
      return { "ms until all were back": Math.round(backMs) };
    });
    await report(
      `${ROOMS} connections lost at one moment`,
      writers,
      seen,
      seen.result,
    );
    await close(writers);
  },

  async switch() {
    const old = live;
    const next = old === blue ? green : blue;
    const writers = await openRooms(ROOMS / 2);
    await next.startAndWait();
    const joined: Writer[] = [];
    const seen = await observe(next, readers, async () => {
      let typing = true;
      const typeOn = async (writer: Writer) => {
        while (typing) await writer.type(3);
      };
      const work = writers.map(typeOn);
      await sleep(5_000);
      await old.control(`/live?slot=${next.name}`);
      // The deploy script moves traffic up to 30 s later.
      await sleep(10_000);
      live = next;
      // Texts are now open in both processes.
      for (const { article } of writers.slice(0, 30)) {
        const other = await joinText(article);
        await other.open();
        joined.push(other);
        work.push(typeOn(other));
      }
      const all = [...writers, ...joined];
      await until(
        async () => (await old.rooms()) === 0,
        120_000,
        "the old process closes its rooms",
        1_000,
      );
      await until(
        () => all.every((writer) => writer.synced),
        120_000,
        "everyone moves to the new process",
      );
      await sleep(5_000);
      typing = false;
      await Promise.all(work);
      await allSaved(all);
      // What one saved reaches the others in the same room at once.
      await sleep(1_000);
      return { "how the old one stopped": await old.control("/stop") };
    });
    await report(
      `A switch to another process with ${writers.length} open texts, ${joined.length} of them open in both`,
      [...writers, ...joined],
      seen,
      seen.result,
    );
    await close([...writers, ...joined]);
  },

  async memory() {
    const people: Writer[][] = [];
    const seen = await observe(live, readers, async () => {
      const heaps: string[] = [];
      for (let round = 0; round < MEMORY_ROUNDS; round++) {
        const writers = await openRooms(100);
        people.push(writers);
        await write(writers, end(20));
        await close(writers);
        const { heapUsed, external, rss } = await live.probe("/gc");
        const mb = (bytes: number) => Math.round(bytes / 2 ** 20);
        heaps.push(`${mb(heapUsed)} + ${mb(external)} (${mb(rss)})`);
        console.log(`round ${round + 1}: ${heaps.at(-1)}`);
      }
      return { "heap + external (resident) in MB after each round": heaps };
    });
    await report(
      `${MEMORY_ROUNDS} rounds of 100 texts opened, written in, and closed`,
      people.flat(),
      seen,
      seen.result,
    );
  },
};

async function main() {
  const asked = process.argv.slice(2);
  const names = asked.length ? asked : Object.keys(scenarios);
  await blue.control(`/live?slot=${blue.name}`);
  await blue.startAndWait();
  await prepareReaders();
  for (const name of names) {
    const scenario = scenarios[name];
    if (!scenario) throw new Error(`There is no scenario "${name}".`);
    opened.length = 0;
    // Each scenario brings readers of its own worlds.
    const before = readers;
    try {
      await scenario();
    } catch (error) {
      failures += 1;
      console.log(`\n## ${name} failed\n${(error as Error).stack}`);
      console.log(countOf(await logOf(live)));
      for (const writer of opened) writer.leave();
      await live.control(`/live?slot=${live.name}`);
    }
    readers = before.slice(0, 30);
  }
  console.log(failures ? `\n${failures} scenarios failed` : "\nAll passed");
  process.exit(failures ? 1 : 0);
}

process.on("unhandledRejection", (error) => {
  console.log(`Unhandled: ${(error as Error).stack}`);
  failures += 1;
});
void main();
