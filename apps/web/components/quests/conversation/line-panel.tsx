"use client";

import { useId, type ReactNode } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import type { ConversationLine } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import { InlineReferences } from "@/components/references/inline-references";
import { CONVERSATION_TEXT_LIMITS } from "@/lib/quests/conversations-api";
import { entityPath } from "@/lib/references";
import {
  ConditionsField,
  OutcomesField,
  type FactsContext,
} from "../fact-uses-field";
import { PersonAvatar } from "../person-avatar";
import { useConversation, useTypedText } from "./editor-context";
import { EndingDestinations } from "./ending-destinations";
import { LineMenu } from "./line-menu";
import { LINE_KINDS } from "./line-text-field";
import { SpeakerField } from "./speaker-field";

function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/** How the speaker talks, from their character page. */
function VoiceNotes({ line }: { line: ConversationLine }) {
  const { characters, projectSlug } = useConversation();
  const { speaker } = line;
  if (!speaker) return null;
  const known = characters.find((c) => c.id === speaker.id);
  const type = known?.customType;
  const notes = known?.voiceNotes?.trim();
  return (
    <div className="space-y-2 border-t pt-4">
      {known && !type && (
        <>
          <h3 className="font-sans text-sm font-medium tracking-normal">
            How {speaker.name} talks
          </h3>
          <p className="text-sm whitespace-pre-wrap text-muted-foreground">
            {notes ? (
              <InlineReferences projectSlug={projectSlug} text={notes} />
            ) : (
              "No voice notes yet. You can write them on the character's page."
            )}
          </p>
        </>
      )}
      <Link
        href={entityPath(
          projectSlug,
          type ? "ITEM" : "CHARACTER",
          type?.slug ?? null,
          speaker.slug,
        )}
        className="text-[13px] text-link underline underline-offset-2 hover:text-foreground"
      >
        Open {speaker.name}
      </Link>
    </div>
  );
}

/** The side panel: everything about the selected line. */
export function LinePanel({
  line,
  onClose,
}: {
  line: ConversationLine;
  /** Left out in a sheet, which has its own close button. */
  onClose?: () => void;
}) {
  const conversation = useConversation();
  const { editor, snapshot, startPick, readOnly } = conversation;
  const facts: FactsContext = {
    projectSlug: conversation.projectSlug,
    recordId: snapshot.conversation.id,
    facts: conversation.facts,
    complete: true,
    onShowPart: (lineId) => conversation.select(lineId, { focus: true }),
    createFact: conversation.createFact,
  };
  const typed = useTypedText(editor, line.id);
  const id = useId();
  const { name } = LINE_KINDS[line.kind];
  const target = snapshot.tree.byId.get(line.goesToId ?? "");
  const spoken = line.kind === "LINE" || line.kind === "REPLY";
  return (
    <div className="space-y-4.5">
      <div className="flex min-h-7 items-center gap-1">
        <h2 className="flex-1 text-[15px]">{name}</h2>
        <LineMenu
          line={line}
          label="More actions"
          className="text-muted-foreground"
        />
        {onClose && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Close"
            className="text-muted-foreground"
            onClick={onClose}
          >
            <X />
          </Button>
        )}
      </div>

      {line.kind === "LINE" && (
        <Field id={`${id}-speaker`} label="Speaker">
          <div className="relative">
            <SpeakerField
              id={`${id}-speaker`}
              line={line}
              className="h-10 pl-10"
            />
            <PersonAvatar
              person={line.speaker}
              className="pointer-events-none absolute top-2 left-2 size-6 text-[10px]"
            />
          </div>
        </Field>
      )}

      {line.kind === "JUMP" ? (
        <div className="space-y-1.5">
          <p className="text-sm font-medium">Goes to</p>
          <p className="text-sm text-muted-foreground">
            {target ? target.text || "Unnamed section" : "A line that is gone"}
          </p>
          <Button
            variant="outline"
            onClick={() => startPick({ kind: "change", jumpId: line.id })}
          >
            Choose another line
          </Button>
        </div>
      ) : (
        <Field
          id={`${id}-text`}
          label={
            line.kind === "ENDING"
              ? "Name of the outcome"
              : line.kind === "CHECK"
                ? "What they roll"
                : name
          }
        >
          <Textarea
            id={`${id}-text`}
            value={typed?.text ?? line.text}
            onChange={(event) =>
              editor.type(line.id, { text: event.target.value })
            }
            onBlur={editor.flush}
            className={line.kind === "LINE" ? "min-h-24" : "min-h-10"}
          />
        </Field>
      )}

      {line.kind === "CHECK" && (
        <Field id={`${id}-difficulty`} label="What it has to reach">
          <Input
            id={`${id}-difficulty`}
            value={typed?.difficulty ?? line.difficulty ?? ""}
            placeholder="Such as 13"
            maxLength={CONVERSATION_TEXT_LIMITS.difficulty}
            onChange={(event) =>
              editor.type(line.id, { difficulty: event.target.value })
            }
            onBlur={editor.flush}
          />
        </Field>
      )}

      {spoken && (
        <Field id={`${id}-direction`} label="How it’s said">
          <Input
            id={`${id}-direction`}
            value={typed?.direction ?? line.direction ?? ""}
            placeholder="Such as in a whisper"
            maxLength={CONVERSATION_TEXT_LIMITS.direction}
            onChange={(event) =>
              editor.type(line.id, { direction: event.target.value })
            }
            onBlur={editor.flush}
          />
        </Field>
      )}

      {(line.kind !== "JUMP" || line.conditions.length > 0) && (
        <Field id={`${id}-only-if`} label="Only if">
          <ConditionsField
            id={`${id}-only-if`}
            value={line.conditions}
            onChange={(conditions) => editor.update(line.id, { conditions })}
            readOnly={readOnly}
            context={facts}
          />
        </Field>
      )}
      {(line.kind !== "JUMP" || line.outcomes.length > 0) && (
        <Field id={`${id}-changes`} label="Changes">
          <OutcomesField
            id={`${id}-changes`}
            value={line.outcomes}
            onChange={(outcomes) => editor.update(line.id, { outcomes })}
            readOnly={readOnly}
            context={facts}
          />
        </Field>
      )}

      {line.kind === "ENDING" && snapshot.conversation.quests.length > 0 && (
        <div className="space-y-2 border-t pt-4">
          <h3 className="font-sans text-sm font-medium tracking-normal">
            What follows
          </h3>
          <div className="flex flex-col items-start gap-1.5 text-muted-foreground">
            <EndingDestinations lineId={line.id} />
          </div>
        </div>
      )}
      {line.kind === "LINE" && <VoiceNotes line={line} />}
    </div>
  );
}
