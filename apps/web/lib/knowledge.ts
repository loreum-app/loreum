import { api } from "@/lib/api";
import type {
  Knowledge,
  KnowledgeGrant,
  KnowledgeGrantInput,
  KnowledgeKind,
  KnowledgeRecipient,
  RecordKnowledgeChange,
} from "@loreum/types";

/*
 * Who knows a record: whether it is secret, and the grants that say who knows
 * it anyway. A form holds what the author changed and sends it in the
 * record's own save, so nobody can read new text by an old grant, or the
 * reverse.
 */

/** A grant as the control holds it, with the names it shows. */
export type GrantDraft = Omit<KnowledgeGrant, "id" | "active"> &
  Partial<Pick<KnowledgeGrant, "id" | "active">>;

/** Whom a grant is for, with the names the control shows. */
export type RecipientDraft = Pick<
  GrantDraft,
  "audience" | "character" | "member"
>;

/**
 * The grants the author changed, one entry for each recipient. Untouched
 * grants are never part of it, so saving an old draft can't bring back one
 * that someone has removed since.
 */
export interface GrantsChange {
  set: GrantDraft[];
  remove: RecipientDraft[];
}

/** The "Who knows this?" control's value, as a form holds it. */
export interface KnowledgeDraft {
  secret: boolean;
  /** Null while the author has changed no grant. */
  grants: GrantsChange | null;
}

/** What a new record's form starts with. */
export const KNOWN_TO_EVERYONE: KnowledgeDraft = {
  secret: false,
  grants: null,
};

/** Tells grants for different recipients apart; a target has one for each. */
export function recipientKey(recipient: RecipientDraft): string {
  return `${recipient.audience}:${recipient.character?.id ?? recipient.member?.id ?? ""}`;
}

export function recipientName(recipient: RecipientDraft): string {
  if (recipient.audience === "ALL_PLAYERS") return "All players";
  return recipient.character?.name ?? recipient.member?.name ?? "";
}

const isFor = (recipient: RecipientDraft) => {
  const key = recipientKey(recipient);
  return (other: RecipientDraft) => recipientKey(other) === key;
};

function sameGrant(a: GrantDraft, b: GrantDraft): boolean {
  return (
    (a.from === null) === (b.from === null) &&
    a.from?.eventId === b.from?.eventId &&
    a.from?.date === b.from?.date &&
    a.note === b.note
  );
}

/** The grants with the author's change applied, the new ones last. */
export function withChange(
  saved: readonly GrantDraft[],
  change: GrantsChange | null,
): GrantDraft[] {
  if (!change) return [...saved];
  const kept = saved.filter((grant) => !change.remove.some(isFor(grant)));
  return [
    ...kept.map((grant) => change.set.find(isFor(grant)) ?? grant),
    ...change.set.filter((grant) => !kept.some(isFor(grant))),
  ];
}

/** The change without what it says about one recipient. */
function without(
  change: GrantsChange | null,
  recipient: RecipientDraft,
): GrantsChange {
  const others = (other: RecipientDraft) => !isFor(recipient)(other);
  return {
    set: change?.set.filter(others) ?? [],
    remove: change?.remove.filter(others) ?? [],
  };
}

const orNull = (change: GrantsChange): GrantsChange | null =>
  change.set.length + change.remove.length > 0 ? change : null;

/** Adds `grant`, or replaces its recipient's; no change if it is as saved. */
export function setGrant(
  saved: readonly GrantDraft[],
  change: GrantsChange | null,
  grant: GrantDraft,
): GrantsChange | null {
  const stored = saved.find(isFor(grant));
  if (stored && sameGrant(stored, grant)) return orNull(without(change, grant));
  // An edited grant keeps its place in the list.
  if (change?.set.some(isFor(grant))) {
    return {
      ...change,
      set: change.set.map((other) => (isFor(grant)(other) ? grant : other)),
    };
  }
  const rest = without(change, grant);
  return { ...rest, set: [...rest.set, grant] };
}

/** Takes the knowledge from a recipient; no change if they never had it. */
export function removeGrant(
  saved: readonly GrantDraft[],
  change: GrantsChange | null,
  recipient: RecipientDraft,
): GrantsChange | null {
  const rest = without(change, recipient);
  if (!saved.some(isFor(recipient))) return orNull(rest);
  const { audience, character, member } = recipient;
  return { ...rest, remove: [...rest.remove, { audience, character, member }] };
}

function recipientInput(recipient: RecipientDraft): KnowledgeRecipient {
  return {
    audience: recipient.audience,
    ...(recipient.character && { character: { id: recipient.character.id } }),
    ...(recipient.member && { member: { id: recipient.member.id } }),
  };
}

function grantInput(grant: GrantDraft): KnowledgeGrantInput {
  return {
    ...recipientInput(grant),
    from: grant.from && {
      eventId: grant.from.eventId,
      date: grant.from.date,
    },
    note: grant.note,
  };
}

function changeInput(change: GrantsChange): RecordKnowledgeChange {
  return {
    set: change.set.map(grantInput),
    remove: change.remove.map(recipientInput),
  };
}

/**
 * The `knowledge` part of a record's POST or PATCH, or of one name or status
 * change in it, to spread into the body. Empty when no grant changed.
 */
export function knowledgeToSave(change: GrantsChange | null): {
  knowledge?: RecordKnowledgeChange;
} {
  return change ? { knowledge: changeInput(change) } : {};
}

/** "Kael", "Kael and Mira", or "Kael and 2 others". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names[0]} and ${names.length - 1} others`;
}

/** The answer to "Who knows this?", in a few words. */
export function knowledgeAnswer(
  secret: boolean,
  grants: readonly RecipientDraft[],
): string {
  if (!secret) return "Everyone";
  if (grants.length === 0) return "Secret";
  if (grants.some((grant) => grant.audience === "ALL_PLAYERS")) {
    return "Known by all players";
  }
  const characters = grants.filter((g) => g.audience === "CHARACTER");
  const members = grants.filter((g) => g.audience === "MEMBER");
  return `Known by ${listNames([...characters, ...members].map(recipientName))}`;
}

function knowledgePath(
  projectSlug: string,
  kind: KnowledgeKind,
  id: string,
): string {
  return `/projects/${projectSlug}/knowledge/${kind}/${id}`;
}

export function getKnowledge(
  projectSlug: string,
  kind: KnowledgeKind,
  id: string,
): Promise<Knowledge> {
  return api<Knowledge>(knowledgePath(projectSlug, kind, id));
}

/**
 * Saves changed grants on their own, for what isn't saved with a form, and
 * answers with what is stored then.
 */
export function patchKnowledge(
  projectSlug: string,
  kind: KnowledgeKind,
  id: string,
  change: GrantsChange,
): Promise<Knowledge> {
  return api<Knowledge>(knowledgePath(projectSlug, kind, id), {
    method: "PATCH",
    body: JSON.stringify(changeInput(change)),
  });
}

/** Whether a request's path is one that patchKnowledge sends. */
export function isKnowledgePath(path: string): boolean {
  return /^\/projects\/[^/]+\/knowledge\//.test(path);
}

/** Whether a request's path undoes a change, which can bring grants back. */
export function isUndoPath(path: string): boolean {
  return /^\/projects\/[^/]+\/history\/[^/]+\/undo$/.test(path);
}
