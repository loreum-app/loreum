"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type {
  Conversation,
  EntityListItem,
  Quest,
  StoryFact,
} from "@loreum/types";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { LoadFailure } from "@/components/load-failure";
import { ConversationEditor } from "@/components/quests/conversation/conversation-editor";
import type { SpeakingCharacter } from "@/components/quests/conversation/editor-context";
import { api, ApiError } from "@/lib/api";
import { fetchConversation, fetchQuest } from "@/lib/quests/conversations-api";
import { listStoryFacts } from "@/lib/quests/api";
import { charactersFirst, isCharacter } from "@/lib/quests/people";
import { useReadsStories } from "@/lib/quests/use-reads-stories";
import { useRecordAddress } from "@/lib/use-record-address";
import { useRouteParams } from "@/lib/use-route-params";

/** The API sends a character's voice notes to authors only. */
type CharacterEntity = EntityListItem & {
  character?: { voiceNotes?: string | null } | null;
};

function toCharacter(entity: CharacterEntity): SpeakingCharacter {
  const { id, name, slug, imageUrl, imageCrop, character, item } = entity;
  return {
    id,
    name,
    slug,
    imageUrl,
    imageCrop,
    voiceNotes: character?.voiceNotes ?? null,
    customType: item?.itemType ?? null,
  };
}

type Load =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "failed"; message: string }
  | {
      status: "ready";
      conversation: Conversation;
      quests: Quest[];
      facts: StoryFact[];
    };

async function loadConversation(
  projectSlug: string,
  conversationSlug: string,
): Promise<{
  load: Load & { status: "ready" };
  characters: SpeakingCharacter[];
}> {
  const [conversation, facts, entities] = await Promise.all([
    fetchConversation(projectSlug, conversationSlug),
    listStoryFacts(projectSlug),
    api<CharacterEntity[]>(
      `/projects/${encodeURIComponent(projectSlug)}/entities`,
    ),
  ]);
  const found = await Promise.all(
    conversation.quests.map((quest) =>
      fetchQuest(projectSlug, quest.slug).catch((error: unknown) => {
        // Deleted since the conversation loaded.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }),
    ),
  );
  const quests = found.filter((quest) => quest !== null);
  return {
    load: { status: "ready", conversation, quests, facts },
    characters: charactersFirst(entities.filter(isCharacter)).map(toCharacter),
  };
}

/** One conversation of the world's quests, for its authors to write. */
export default function ConversationPage() {
  const { slug } = useRouteParams<{ slug: string }>();
  const { slug: conversationSlug, visit, follow } = useRecordAddress();
  const mayRead = useReadsStories();
  const router = useRouter();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [characters, setCharacters] = useState<SpeakingCharacter[]>([]);
  const [attempt, setAttempt] = useState(0);
  const { openCreate, dialog } = usePickerCreate(slug);

  useEffect(() => {
    if (!mayRead) return;
    let stale = false;
    loadConversation(slug, conversationSlug)
      .then((loaded) => {
        if (stale) return;
        setLoad(loaded.load);
        setCharacters(loaded.characters);
      })
      .catch((error: unknown) => {
        if (stale) return;
        const refused =
          error instanceof ApiError &&
          (error.status === 404 || error.status === 403);
        setLoad(
          refused
            ? { status: "missing" }
            : {
                status: "failed",
                message:
                  error instanceof ApiError
                    ? `The conversation couldn't load. ${error.message}`
                    : "The conversation couldn't load. Check your connection and try again.",
              },
        );
      });
    return () => {
      stale = true;
    };
  }, [slug, conversationSlug, visit, mayRead, attempt]);

  const createCharacter = useCallback(
    (
      characterName: string,
      onCreated: (character: SpeakingCharacter) => void,
    ) =>
      openCreate({
        kind: "entity",
        entityType: "CHARACTER",
        name: characterName,
        onCreated: (entity) => {
          const character = toCharacter(entity);
          setCharacters((current) => [...current, character]);
          onCreated(character);
        },
      }),
    [openCreate],
  );

  if (!mayRead || load.status === "missing") {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Conversation not found</p>
      </div>
    );
  }
  if (load.status === "loading") {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }
  if (load.status === "failed") {
    return (
      <LoadFailure
        message={load.message}
        onRetry={() => {
          setLoad({ status: "loading" });
          setAttempt((count) => count + 1);
        }}
      />
    );
  }

  const { conversation, quests, facts } = load;
  return (
    <>
      <ConversationEditor
        key={conversation.id}
        projectSlug={slug}
        conversation={conversation}
        quests={quests}
        facts={facts}
        characters={characters}
        createCharacter={createCharacter}
        followAddress={follow}
        onDeleted={() =>
          router.push(`/projects/${encodeURIComponent(slug)}/quests`)
        }
      />
      {dialog}
    </>
  );
}
