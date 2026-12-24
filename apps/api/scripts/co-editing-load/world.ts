import { createHmac, randomUUID } from "node:crypto";
import { JwtService } from "@nestjs/jwt";
import { createPgAdapter } from "../../src/prisma/pg-adapter";
import { PrismaClient } from "../../generated/prisma/client";

/** Someone with a session, who connects from an address of their own. */
export interface Person {
  userId: string;
  name: string;
  headers: Record<string, string>;
}

export interface Article {
  id: string;
  slug: string;
  world: string;
}

export function connectToLoadDatabase(): PrismaClient {
  const url = process.env.DATABASE_URL ?? "";
  if (!new URL(url).pathname.endsWith("_load")) {
    throw new Error(
      'The load test needs a database whose name ends in "_load".',
    );
  }
  return new PrismaClient({
    adapter: createPgAdapter({ connectionString: url }),
  });
}

const WORDS =
  "the tide came in over the salt flats and nobody on the quay spoke of the heir who had gone north with the last boats of autumn".split(
    " ",
  );

/** Prose in paragraphs of about 400 characters. */
export function prose(characters: number): string {
  const paragraphs: string[] = [];
  let length = 0;
  for (let word = 0; length < characters;) {
    let paragraph = `Paragraph ${paragraphs.length + 1}:`;
    while (paragraph.length < 400)
      paragraph += ` ${WORDS[word++ % WORDS.length]}`;
    paragraphs.push(`${paragraph}.`);
    length += paragraph.length + 3;
  }
  return paragraphs.join("\n\n").slice(0, characters).trimEnd();
}

/** Prose with a mark or a link in every few words. */
export function denseProse(characters: number): string {
  const line =
    "**The tide** came _in over_ the `salt` flats, and [nobody](https://example.com) ~~ever~~ spoke of **_the heir_**. ";
  const paragraph = line.repeat(4).trimEnd();
  const count = Math.floor(characters / (paragraph.length + 2));
  return Array.from({ length: count }, () => paragraph).join("\n\n");
}

/** Adds the people, worlds, and texts of a run straight to the database. */
export class LoadWorlds {
  private people = 0;
  private articles = 0;
  private readonly jwt = new JwtService({ secret: process.env.JWT_SECRET });

  constructor(readonly prisma: PrismaClient) {}

  async addPerson(): Promise<Person> {
    const number = (this.people += 1);
    const name = `writer-${number}`;
    const user = await this.prisma.user.create({
      data: {
        email: `${name}@example.com`,
        emailVerified: true,
        name,
        username: name,
        profile: { create: {} },
        preferences: { create: {} },
      },
    });
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenFamily: randomUUID(),
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const token = this.jwt.sign({
      sub: user.id,
      email: user.email,
      roles: user.roles,
      sessionId: session.id,
      tokenFamily: session.tokenFamily,
    });
    const signed = `${session.id}:${Date.now()}`;
    const signature = createHmac("sha256", process.env.JWT_SECRET!)
      .update(signed)
      .digest("hex");
    const csrf = `${signed}:${signature}`;
    return {
      userId: user.id,
      name,
      headers: {
        Cookie: `auth_token=${token}; csrf_token=${csrf}`,
        "x-csrf-token": csrf,
        "x-forwarded-for": `20.0.${number >> 8}.${number & 255}`,
      },
    };
  }

  /** A world with entities, for its lists to have a usual length. */
  async addWorld(owner: Person, name: string): Promise<string> {
    const { id } = await this.prisma.project.create({
      data: { name, slug: name, ownerId: owner.userId },
    });
    await this.prisma.entity.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        projectId: id,
        type: "CHARACTER" as const,
        name: `Character ${index}`,
        slug: `character-${index}`,
        description: prose(500),
      })),
    });
    return name;
  }

  async addMember(
    world: string,
    { userId }: Person,
    role: "AUTHOR" | "PLAYER",
  ): Promise<void> {
    await this.prisma.worldMember.create({
      data: {
        project: { connect: { slug: world } },
        user: { connect: { id: userId } },
        role,
        grandfathered: true,
      },
    });
  }

  async addArticle(world: string, content: string): Promise<Article> {
    const slug = `article-${(this.articles += 1)}`;
    const { id } = await this.prisma.loreArticle.create({
      data: {
        project: { connect: { slug: world } },
        title: slug,
        slug,
        content,
      },
    });
    return { id, slug, world };
  }
}
