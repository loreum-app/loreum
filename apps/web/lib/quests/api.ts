import type {
  Conversation,
  ConversationSummary,
  CreateConversationRequest,
  CreateQuestRequest,
  PlayerQuest,
  Quest,
  QuestFlowChange,
  QuestPhrase,
  QuestSummary,
  UpdateQuestRequest,
} from "@loreum/types";
import { api, apiWithHistoryEntry, ApiError } from "@/lib/api";

const worldPath = (projectSlug: string) =>
  `/projects/${encodeURIComponent(projectSlug)}`;

const questPath = (projectSlug: string, questSlug: string) =>
  `${worldPath(projectSlug)}/quests/${encodeURIComponent(questSlug)}`;

const send = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

/** Every quest for an author, and the shown ones for anyone else. */
export function listQuests(
  projectSlug: string,
): Promise<(QuestSummary | PlayerQuest)[]> {
  return api(`${worldPath(projectSlug)}/quests`);
}

export function getQuest(
  projectSlug: string,
  questSlug: string,
): Promise<Quest | PlayerQuest> {
  return api(questPath(projectSlug, questSlug));
}

export function createQuest(
  projectSlug: string,
  request: CreateQuestRequest,
): Promise<Quest> {
  return api(`${worldPath(projectSlug)}/quests`, send("POST", request));
}

export function deleteQuest(
  projectSlug: string,
  questSlug: string,
): Promise<void> {
  return api(questPath(projectSlug, questSlug), { method: "DELETE" });
}

/** Changes a quest's details. Returns the quest and its history entry. */
export function updateQuest(
  projectSlug: string,
  questSlug: string,
  request: UpdateQuestRequest,
): Promise<{ data: Quest; historyEntryId: string | null }> {
  return apiWithHistoryEntry(
    questPath(projectSlug, questSlug),
    send("PATCH", request),
  );
}

/** Changes a quest's flowchart. Returns the quest and its history entry. */
export function changeFlow(
  projectSlug: string,
  questSlug: string,
  change: QuestFlowChange,
): Promise<{ data: Quest; historyEntryId: string | null }> {
  return apiWithHistoryEntry(
    `${questPath(projectSlug, questSlug)}/flow`,
    send("PATCH", change),
  );
}

export function undoHistoryEntry(
  projectSlug: string,
  historyEntryId: string,
): Promise<unknown> {
  return api(`${worldPath(projectSlug)}/history/${historyEntryId}/undo`, {
    method: "POST",
  });
}

export function listPhrases(projectSlug: string): Promise<QuestPhrase[]> {
  return api(`${worldPath(projectSlug)}/quests/phrases`);
}

export function listConversations(
  projectSlug: string,
): Promise<ConversationSummary[]> {
  return api(`${worldPath(projectSlug)}/conversations`);
}

export function createConversation(
  projectSlug: string,
  request: CreateConversationRequest,
): Promise<Conversation> {
  return api(`${worldPath(projectSlug)}/conversations`, send("POST", request));
}

/** Pages in the workspace. */
export const questsHref = (projectSlug: string) =>
  `/projects/${encodeURIComponent(projectSlug)}/quests`;

export const questHref = (projectSlug: string, questSlug: string) =>
  `${questsHref(projectSlug)}/${encodeURIComponent(questSlug)}`;

export const conversationsHref = (projectSlug: string) =>
  `${questsHref(projectSlug)}/conversations`;

export const conversationHref = (
  projectSlug: string,
  conversationSlug: string,
) =>
  `${conversationsHref(projectSlug)}/${encodeURIComponent(conversationSlug)}`;

/** Whether the API answered that there is no such record or section. */
export function isMissing(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** "Couldn't <action>." with the API's reason when it gave one. */
export function failureMessage(error: unknown, action: string): string {
  return error instanceof ApiError && error.message
    ? `Couldn't ${action}. ${error.message}`
    : `Couldn't ${action}. Check your connection and try again.`;
}
