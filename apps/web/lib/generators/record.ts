import type {
  CreateEntityRequest,
  CreateLoreArticleRequest,
  CreateQuestRequest,
} from "@loreum/types";
import type { ResultPart } from "./result";
import type { RecordTarget } from "./types";

/** A result as the fields of a record, for the author to review and change. */
export interface RecordDraft {
  name: string;
  /** Unused for a lore article, which has none. */
  summary: string;
  /** An entity's description, a quest's notes, or an article's text. */
  text: string;
  /** Text only authors see. Entities have a field for it. */
  secrets: string;
  /** Hides the whole record from players and the public wiki. */
  secret: boolean;
}

const lines = (parts: readonly ResultPart[]) =>
  parts.map(({ part, text }) => `**${part.label}:** ${text}`).join("\n\n");

/**
 * The record a result becomes. The result's second line, which says what the
 * thing is, is the summary. A quest and a lore article have no Secrets field:
 * a quest's notes are for authors anyway, and an article that holds a secret
 * line starts out hidden.
 */
export function draftFrom(
  parts: readonly ResultPart[],
  target: RecordTarget,
): RecordDraft {
  const [name, ...rest] = parts;
  const [summary, ...others] = rest;
  const draft = {
    name: name?.text ?? "",
    summary: summary?.text ?? "",
    secrets: "",
    secret: false,
  };
  if (target === "QUEST") return { ...draft, text: lines(others) };
  if (target === "LORE") {
    return {
      ...draft,
      summary: "",
      text: lines(rest),
      secret: rest.some(({ part }) => part.secret),
    };
  }
  return {
    ...draft,
    text: lines(others.filter(({ part }) => !part.secret)),
    secrets: lines(others.filter(({ part }) => part.secret)),
  };
}

export interface CreateRequest {
  path: string;
  body: CreateEntityRequest | CreateQuestRequest | CreateLoreArticleRequest;
}

const filled = (text: string) => text.trim() || undefined;

/** The request that saves a reviewed draft in a world. */
export function createRequest(
  worldSlug: string,
  target: RecordTarget,
  draft: RecordDraft,
  /** An item's custom type, by id. */
  itemTypeId?: string,
): CreateRequest {
  const base = `/projects/${worldSlug}`;
  const name = draft.name.trim();
  switch (target) {
    case "QUEST":
      return {
        path: `${base}/quests`,
        body: {
          name,
          summary: filled(draft.summary),
          notes: filled(draft.text),
        },
      };
    case "LORE":
      return {
        path: `${base}/lore`,
        body: {
          title: name,
          content: draft.text.trim(),
          secret: draft.secret,
        },
      };
    default:
      return {
        path: `${base}/entities`,
        body: {
          type: target,
          name,
          summary: filled(draft.summary),
          description: filled(draft.text),
          secrets: filled(draft.secrets),
          secret: draft.secret,
          ...(itemTypeId && { item: { itemTypeId } }),
        },
      };
  }
}
