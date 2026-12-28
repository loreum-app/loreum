import { BadRequestException, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import {
  KNOWLEDGE_KINDS,
  KNOWLEDGE_NOTE_MAX,
  type KnowledgeKind,
  type KnowledgeRecipient,
} from "@loreum/types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { resolveEntitySlug } from "../../common/utils/resolve-slugs";
import { MAX_GRANTS } from "../../knowledge/knowledge-writes";
import { KnowledgeService } from "../../knowledge/knowledge.service";
import { McpAuthContext } from "../../oauth/oauth.types";
import { PrismaService } from "../../prisma/prisma.service";
import {
  ToolRegistrar,
  idArg,
  mcpViewer,
  slugArg,
  writtenDateArg,
} from "../tool-utils";
import { WorldAccessService } from "../../world-access/world-access.service";

const recipientShape = {
  allPlayers: z.literal(true).optional().describe("Every player of the world"),
  characterSlug: slugArg("character")
    .optional()
    .describe("A character, and through them the players who play them"),
  memberId: idArg("player")
    .optional()
    .describe("One player, by a memberId from get_knowledge's players"),
};

const RECIPIENT_NOTE =
  "Name one recipient: allPlayers, characterSlug, or memberId.";

const momentShape = {
  eventId: idArg("timeline event").optional(),
  date: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      "In place of an event: ISO YYYY-MM-DD in standard-calendar worlds, the numeric position as text in custom-calendar worlds",
    ),
  dateWritten: writtenDateArg("In place of an event or date: the date"),
};

const kindArg = (kinds: readonly KnowledgeKind[]) =>
  z
    .enum(kinds as [KnowledgeKind, ...KnowledgeKind[]])
    .describe(
      "What it is: a whole record, or one other name (name), status change (status), or secret section of a record",
    );

const targetArg = z
  .string()
  .min(1)
  .max(200)
  .describe(
    "Slug for entity, lore, era, and quest; id for event, relationship, name, status, and section (get_entity lists the ids of names and statuses)",
  );

type RecipientArgs = {
  allPlayers?: true;
  characterSlug?: string;
  memberId?: string;
};

/**
 * Who knows what, for the authors' connections: a player's connection has
 * none of these tools.
 */
export function registerKnowledgeTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  deps: {
    knowledge: KnowledgeService;
    worldAccess: WorldAccessService;
    prisma: PrismaService;
    questsEnabled: boolean;
  },
) {
  const kinds = KNOWLEDGE_KINDS.filter(
    (kind) => kind !== "quest" || deps.questsEnabled,
  );

  reg.tool(
    "get_knowledge",
    {
      title: "See who knows something",
      description:
        "Whether a record, other name, status change, or section is hidden from players, and which characters and players know it anyway, from when, and how they learned it. For a quest, secret means it is not shown to players. active is false while the players' present (get_project → timeline.playersNow) hasn't reached the moment they learn it. players lists the world's players with their characters.",
      access: "read",
      roles: "authors",
      input: z.object({ kind: kindArg(kinds), target: targetArg }),
    },
    async ({ kind, target }) => ({
      ...(await deps.knowledge.get(
        ctx.projectId,
        kind,
        await targetId(deps.prisma, ctx.projectId, kind, target),
      )),
      players: await deps.knowledge.players(ctx.projectId),
    }),
  );

  reg.tool(
    "get_character_knowledge",
    {
      title: "See what a character knows",
      description:
        "Everything set as known to a character that players don't see otherwise, in story order: what they knew from the start, then by when they learned it. Use it to keep a scene to what its characters know.",
      access: "read",
      roles: "authors",
      input: z.object({ characterSlug: slugArg("character") }),
    },
    async ({ characterSlug }) =>
      deps.knowledge.ofCharacter(
        ctx.projectId,
        await resolveEntitySlug(
          deps.prisma,
          ctx.projectId,
          characterSlug,
          "characterSlug",
          "CHARACTER",
        ),
      ),
  );

  reg.operation(
    "change_knowledge",
    {
      description: `Change who knows one record, other name, status change, or section. reveal adds recipients or changes what is stored for them, and hide removes them; everyone else stays as they are. Before you write text into a record that someone it is revealed to must not read, hide it from them first. secret marks it secret or not (for a quest, true means not shown to players); revealing something doesn't make it secret, and players see anything that isn't secret. A relationship stays hidden from a reader who can't see both of its ends. A section in an entity's notes can't be revealed, because only authors read notes, and a section moved out of them is known to nobody. ${RECIPIENT_NOTE}`,
      input: z.object({
        kind: kindArg(kinds),
        target: targetArg,
        secret: z.boolean().optional(),
        reveal: z
          .array(
            z.object({
              ...recipientShape,
              from: z
                .object(momentShape)
                .nullable()
                .optional()
                .describe(
                  "When they learn it: an eventId or a date. null means they knew from the start, which a new recipient gets when you leave it out",
                ),
              note: z
                .string()
                .nullable()
                .optional()
                .describe(
                  `How they learned it, for the authors only, in at most ${KNOWLEDGE_NOTE_MAX} characters`,
                ),
            }),
          )
          .max(MAX_GRANTS)
          .optional(),
        hide: z.array(z.object(recipientShape)).max(MAX_GRANTS).optional(),
      }),
    },
    async ({ kind, target, secret, reveal = [], hide = [] }) => {
      if (
        reveal.some(
          ({ from }) => from?.eventId && (from.date || from.dateWritten),
        )
      ) {
        throw new BadRequestException("from is either an eventId or a date.");
      }
      await mcpViewer(deps.worldAccess, ctx, "author");
      const id = await targetId(deps.prisma, ctx.projectId, kind, target);
      const revealed = await Promise.all(
        reveal.map(async ({ from, note, ...recipient }) => ({
          ...(await recipientOf(deps.prisma, ctx.projectId, recipient)),
          ...(from !== undefined && { from }),
          ...(note !== undefined && { note }),
        })),
      );
      const hidden = await Promise.all(
        hide.map((recipient) =>
          recipientOf(deps.prisma, ctx.projectId, recipient),
        ),
      );
      const { knowledge } = await deps.knowledge.change(
        ctx.projectId,
        kind,
        id,
        // A field the call leaves out keeps what is stored for the recipient.
        (stored) => ({
          secret,
          set: revealed.map((grant) => {
            const known = stored.grants.find(
              (candidate) => keyOf(candidate) === keyOf(grant),
            );
            return { from: known?.from, note: known?.note, ...grant };
          }),
          remove: hidden,
        }),
        auditContextFromMcp(ctx),
      );
      return { kind, target, ...knowledge };
    },
  );

  reg.operation(
    "set_players_now",
    {
      description:
        "Move the players' present: how far the players are in the story, as an eventId or a date. Things revealed from a later moment stay hidden from them until it gets there. clear: true removes it, and then everything revealed is known at once.",
      input: z.object({
        ...momentShape,
        clear: z.literal(true).optional(),
      }),
    },
    async ({ eventId, date, dateWritten, clear }) => {
      await mcpViewer(deps.worldAccess, ctx, "author");
      const written = dateWritten ?? undefined;
      if (
        [eventId, date, written, clear].filter((v) => v !== undefined)
          .length !== 1
      ) {
        throw new BadRequestException(
          "Send one of eventId, date, dateWritten, or clear: true.",
        );
      }
      const { playersNow } = await deps.knowledge.setPlayersNow(
        ctx.projectId,
        clear ? { eventId: null } : { eventId, date, dateWritten: written },
        auditContextFromMcp(ctx),
      );
      return playersNow;
    },
  );
}

const keyOf = (grant: KnowledgeRecipient) =>
  `${grant.audience}:${grant.character?.id ?? grant.member?.id ?? ""}`;

async function recipientOf(
  prisma: PrismaService,
  projectId: string,
  { allPlayers, characterSlug, memberId }: RecipientArgs,
): Promise<KnowledgeRecipient> {
  const named = [allPlayers, characterSlug, memberId].filter(
    (value) => value !== undefined,
  );
  if (named.length !== 1) throw new BadRequestException(RECIPIENT_NOTE);
  if (characterSlug !== undefined) {
    const id = await resolveEntitySlug(
      prisma,
      projectId,
      characterSlug,
      "characterSlug",
      "CHARACTER",
    );
    return { audience: "CHARACTER", character: { id } };
  }
  return memberId !== undefined
    ? { audience: "MEMBER", member: { id: memberId } }
    : { audience: "ALL_PLAYERS" };
}

/** The id of what a call names by slug or id; see targetArg. */
async function targetId(
  prisma: PrismaService,
  projectId: string,
  kind: KnowledgeKind,
  target: string,
): Promise<string> {
  const bySlug = {
    where: { projectId_slug: { projectId, slug: target } },
    select: { id: true },
  };
  const found = (row: { id: string } | null, what: string) => {
    if (!row) throw new NotFoundException(`${what} "${target}" not found`);
    return row.id;
  };
  switch (kind) {
    case "entity":
      return resolveEntitySlug(prisma, projectId, target, "target");
    case "lore":
      return found(await prisma.loreArticle.findUnique(bySlug), "Lore article");
    case "era":
      return found(await prisma.era.findUnique(bySlug), "Era");
    case "quest":
      return found(await prisma.quest.findUnique(bySlug), "Quest");
    default:
      return target;
  }
}
