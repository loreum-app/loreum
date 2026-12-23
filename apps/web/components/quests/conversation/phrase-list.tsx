"use client";

import Link from "next/link";
import { samePhrase } from "@loreum/references";
import {
  QUEST_LIMITS,
  type ConversationLine,
  type QuestPhraseUse,
} from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { conversationHref, questHref } from "@/lib/quests/conversations-api";
import { phraseNamed } from "@/lib/quests/conversations-links";
import { PhraseChip } from "../phrase-chip";
import { useConversation } from "./editor-context";

/** Links to the cards and lines that use a phrase, each once. */
function PhraseUses({
  label,
  uses,
}: {
  label: string;
  uses: readonly QuestPhraseUse[];
}) {
  const { projectSlug, snapshot, select } = useConversation();
  const linkClass =
    "text-left text-link underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <p className="text-[13px] text-muted-foreground">
      {label}{" "}
      {uses.map((use, index) => {
        const text = use.part.text || use.name;
        return (
          <span key={`${use.id}/${use.part.id}`}>
            {index > 0 && ", "}
            {use.id === snapshot.conversation.id ? (
              <button
                type="button"
                className={linkClass}
                onClick={() => select(use.part.id, { focus: true })}
              >
                {text}
              </button>
            ) : (
              <Link
                className={linkClass}
                href={
                  use.kind === "quest"
                    ? questHref(projectSlug, use.slug)
                    : conversationHref(projectSlug, use.slug)
                }
              >
                {text}
              </Link>
            )}
          </span>
        );
      })}
    </p>
  );
}

/**
 * The phrases a line needs or makes true, with where each one is made true or
 * needed. The picker offers the world's phrases, so a condition is written
 * the same way in each place.
 */
export function PhraseList({
  kind,
  line,
}: {
  kind: "needed" | "made-true";
  line: ConversationLine;
}) {
  const { editor, phrases } = useConversation();
  const needed = kind === "needed";
  const field = needed ? "onlyIf" : "makesTrue";
  const chosen = line[field];
  const save = (next: string[]) => editor.update(line.id, { [field]: next });
  const add = (text: string) => {
    if (text && !chosen.some((phrase) => samePhrase(phrase, text))) {
      save([...chosen, text]);
    }
  };
  const pickerId = `${line.id}-${kind}`;
  return (
    <div className="space-y-2">
      <Label htmlFor={pickerId}>{needed ? "Only if" : "Makes true"}</Label>
      {chosen.map((text) => {
        const phrase = phraseNamed(phrases, text);
        const uses = (needed ? phrase?.madeTrueBy : phrase?.neededBy) ?? [];
        return (
          <div key={text} className="space-y-1">
            <PhraseChip
              kind={kind}
              text={text}
              onRemove={() => save(chosen.filter((other) => other !== text))}
            />
            {uses.length > 0 ? (
              <PhraseUses
                label={needed ? "Made true by" : "Needed for"}
                uses={uses}
              />
            ) : (
              <p className="text-[13px] text-muted-foreground">
                {needed
                  ? "Nothing makes this true, so Try it shows it as a note."
                  : "Nothing needs this yet."}
              </p>
            )}
          </div>
        );
      })}
      {chosen.length < QUEST_LIMITS.phrases && (
        <Combobox
          id={pickerId}
          className="w-auto border-transparent bg-transparent px-0 font-medium before:mr-0.5 before:text-base before:leading-none before:content-['+'] hover:text-foreground dark:bg-transparent dark:hover:bg-transparent [&>svg]:hidden"
          options={phrases
            .filter(({ text }) => !chosen.some((c) => samePhrase(c, text)))
            .map(({ text }) => ({ value: text, label: text }))}
          value=""
          onValueChange={add}
          placeholder={needed ? "Add a condition" : "Add something"}
          searchPlaceholder={
            needed ? "Such as Persuasion 14 or higher" : "Such as Fenn owes us"
          }
          emptyMessage="Type a short phrase."
          createLabel="Add"
          createNeedsQuery
          createOnEnter
          maxLength={QUEST_LIMITS.phraseLength}
          onCreate={add}
        />
      )}
    </div>
  );
}
