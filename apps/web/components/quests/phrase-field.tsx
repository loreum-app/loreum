"use client";

import Link from "next/link";
import { Check, Lock, X } from "lucide-react";
import {
  QUEST_LIMITS,
  type QuestPhrase,
  type QuestPhraseUse,
} from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { QuestChip } from "@/components/quests/quest-rows";
import { conversationHref, questHref } from "@/lib/quests/api";
import { addPhrase, findPhrase, normalizePhrase } from "@/lib/quests/phrases";

const linkClass = "text-link underline underline-offset-2";

/** What the panel needs to say where a phrase becomes true. */
export interface PhraseContext {
  projectSlug: string;
  questId: string;
  phrases: QuestPhrase[];
  /** Whether the world's phrases have loaded, and not only this quest's. */
  complete: boolean;
  /** Selects the card or path in this quest that has the id. */
  onShowPart: (partId: string) => void;
}

/** How many places a phrase names before it only counts the rest. */
const NAMED_USES = 3;

function UseLink({
  use,
  context,
}: {
  use: QuestPhraseUse;
  context: PhraseContext;
}) {
  if (use.kind === "conversation") {
    return (
      <Link
        href={conversationHref(context.projectSlug, use.slug)}
        className={linkClass}
      >
        {use.name}
      </Link>
    );
  }
  if (use.id === context.questId) {
    return (
      <button
        type="button"
        className={linkClass}
        onClick={() => context.onShowPart(use.part.id)}
      >
        {use.part.text || "Untitled"}
      </button>
    );
  }
  return (
    <>
      <Link
        href={questHref(context.projectSlug, use.slug)}
        className={linkClass}
      >
        {use.name}
      </Link>
      {use.part.text && ` (${use.part.text})`}
    </>
  );
}

/** Where a condition becomes true, or that it is only a note. */
function BecomesTrue({
  phrase,
  context,
}: {
  phrase: string;
  context: PhraseContext;
}) {
  const uses = findPhrase(context.phrases, phrase)?.madeTrueBy ?? [];
  if (uses.length === 0) {
    // Another quest or a conversation may still make it true.
    if (!context.complete) return null;
    return (
      <p className="text-[13px] text-muted-foreground">
        Nothing makes this true, so it is a note for whoever runs the quest.
      </p>
    );
  }
  const named = uses.slice(0, NAMED_USES);
  const more = uses.length - named.length;
  return (
    <p className="text-[13px] text-muted-foreground">
      Becomes true in{" "}
      {named.map((use, index) => (
        <span key={`${use.kind}-${use.part.id}`}>
          {index > 0 && ", "}
          <UseLink use={use} context={context} />
        </span>
      ))}
      {more > 0 && ` and ${more} more`}
    </p>
  );
}

/**
 * A list of short phrases: what an option needs, or what becomes true. The
 * picker suggests the phrases the world already uses, so the same thing is
 * written the same way, and takes any other text too.
 */
export function PhraseField({
  id,
  kind,
  value,
  onChange,
  readOnly,
  context,
}: {
  /** The picker's id, so a label can name it. */
  id: string;
  kind: "onlyIf" | "makesTrue";
  value: string[];
  onChange: (phrases: string[]) => void;
  readOnly: boolean;
  context: PhraseContext;
}) {
  const Icon = kind === "onlyIf" ? Lock : Check;
  const chosen = new Set(value.map(normalizePhrase));
  const add = (text: string) => {
    const next = addPhrase(value, text);
    if (next !== value) onChange(next);
  };
  return (
    <div className="min-w-0 space-y-1.5">
      {value.map((phrase) => (
        <div key={phrase} className="space-y-1">
          <QuestChip className="max-w-full shrink py-1">
            <Icon aria-hidden className="shrink-0" />
            <span className="min-w-0 break-words">{phrase}</span>
            {!readOnly && (
              <button
                type="button"
                aria-label={`Remove "${phrase}"`}
                className="-mr-1 rounded p-0.5 text-muted-foreground hover:text-foreground"
                onClick={() =>
                  onChange(value.filter((other) => other !== phrase))
                }
              >
                <X aria-hidden />
              </button>
            )}
          </QuestChip>
          {kind === "onlyIf" && (
            <BecomesTrue phrase={phrase} context={context} />
          )}
        </div>
      ))}
      {!readOnly && value.length < QUEST_LIMITS.phrases && (
        <Combobox
          id={id}
          options={context.phrases
            .filter((phrase) => !chosen.has(normalizePhrase(phrase.text)))
            .map((phrase) => ({
              value: phrase.text,
              label: phrase.text,
              sublabel: phrase.madeTrueBy[0]?.name,
            }))}
          value=""
          onValueChange={add}
          placeholder="Add something"
          searchPlaceholder="Search or type a phrase..."
          emptyMessage="No phrases match."
          onCreate={add}
          createLabel="Add"
          createNeedsQuery
          createOnEnter
          maxLength={QUEST_LIMITS.phraseLength}
          className="-ml-2 h-7 w-auto border-transparent px-2 dark:bg-transparent [&>svg]:hidden"
        />
      )}
    </div>
  );
}
