import type { Conversation, Quest, QuestPhrase } from "@loreum/types";
import { api, apiWithHistoryEntry } from "@/lib/api";
import type { ConversationChange } from "./conversations-changes";

/** The longest texts the API accepts, in characters. */
export const CONVERSATION_TEXT_LIMITS = {
  name: 200,
  direction: 200,
  difficulty: 50,
} as const;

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

/** Refused, with the quests' names, while a quest uses the conversation. */
export function deleteConversation(
  projectSlug: string,
  slug: string,
): Promise<void> {
  return api(conversationRoute(projectSlug, slug), { method: "DELETE" });
}

/** Saves one change, and names the history entry it recorded. */
export function saveConversation(
  projectSlug: string,
  slug: string,
  change: ConversationChange,
): Promise<{ data: Conversation; historyEntryId: string | null }> {
  const route = conversationRoute(projectSlug, slug);
  return "details" in change
    ? apiWithHistoryEntry(route, {
        method: "PATCH",
        body: JSON.stringify(change.details),
      })
    : apiWithHistoryEntry(`${route}/lines`, {
        method: "PATCH",
        body: JSON.stringify(change),
      });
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
