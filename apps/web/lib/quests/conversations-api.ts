import type {
  Conversation,
  ConversationLineChange,
  Quest,
  QuestPhrase,
  UpdateConversationRequest,
} from "@loreum/types";
import { api, apiWithHistoryEntry } from "@/lib/api";

/** The longest texts the API accepts, in characters. */
export const CONVERSATION_TEXT_LIMITS = { name: 200, direction: 200 } as const;

const world = (projectSlug: string) =>
  `/projects/${encodeURIComponent(projectSlug)}`;

const conversationRoute = (projectSlug: string, slug: string) =>
  `${world(projectSlug)}/conversations/${encodeURIComponent(slug)}`;

export function fetchConversation(
  projectSlug: string,
  slug: string,
): Promise<Conversation> {
  return api(conversationRoute(projectSlug, slug));
}

export function fetchQuest(projectSlug: string, slug: string): Promise<Quest> {
  return api(`${world(projectSlug)}/quests/${encodeURIComponent(slug)}`);
}

export function fetchPhrases(projectSlug: string): Promise<QuestPhrase[]> {
  return api(`${world(projectSlug)}/quests/phrases`);
}

export function updateConversation(
  projectSlug: string,
  slug: string,
  change: UpdateConversationRequest,
): Promise<Conversation> {
  return api(conversationRoute(projectSlug, slug), {
    method: "PATCH",
    body: JSON.stringify(change),
  });
}

/** Refused, with the quests' names, while a quest uses the conversation. */
export function deleteConversation(
  projectSlug: string,
  slug: string,
): Promise<void> {
  return api(conversationRoute(projectSlug, slug), { method: "DELETE" });
}

/** Saves a change to the lines as one history entry. */
export async function saveLines(
  projectSlug: string,
  slug: string,
  change: ConversationLineChange,
): Promise<{ conversation: Conversation; historyEntryId: string | null }> {
  const { data, historyEntryId } = await apiWithHistoryEntry<Conversation>(
    `${conversationRoute(projectSlug, slug)}/lines`,
    { method: "PATCH", body: JSON.stringify(change) },
  );
  return { conversation: data, historyEntryId };
}

export async function undoHistoryEntry(
  projectSlug: string,
  historyEntryId: string,
): Promise<void> {
  await api(`${world(projectSlug)}/history/${historyEntryId}/undo`, {
    method: "POST",
  });
}

/** Workspace pages of quests and conversations. */
export const questHref = (projectSlug: string, slug: string) =>
  `${world(projectSlug)}/quests/${encodeURIComponent(slug)}`;

export const conversationHref = (projectSlug: string, slug: string) =>
  `${world(projectSlug)}/quests/conversations/${encodeURIComponent(slug)}`;
