"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Dices,
  Flag,
  Lock,
  MessageSquare,
  NotebookText,
  Play,
  Split,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import {
  choosePlayOption,
  factPhrase,
  goBack,
  playOptions,
  startPlay,
  type PlayEntry,
  type PlayOption,
  type PlayResult,
  type PlayScript,
} from "@loreum/references";
import type { ConversationLine, QuestNode, QuestNodeKind } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@loreum/ui/dialog";
import { InlineReferences } from "@/components/references/inline-references";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import { LoadFailure } from "@/components/load-failure";
import { referenceWords } from "@/lib/article-outline";
import { cn } from "@/lib/utils";
import { FactChip } from "../fact-chip";
import { PersonAvatar } from "../person-avatar";

/** What the options that have no text of their own say. */
function optionText(option: PlayOption): string {
  switch (option.kind) {
    case "continue":
      return "Continue";
    case "outcome":
      return option.key === "PASS" ? "They pass" : "They fail";
    case "decision":
      return option.key === "TRUE" ? "It's true" : "It isn't true";
    case "back":
      return "Ask about something else";
    case "leave":
      return "Leave the conversation";
    default:
      // A button can't hold links, so references show as their words.
      return referenceWords(option.label);
  }
}

const checkText = (line: ConversationLine | undefined) =>
  [line?.text || "a check", line?.difficulty].filter(Boolean).join(" ");

/** What is played, with the records its steps name. */
export interface PlayMaterial {
  script: PlayScript;
  lines: ReadonlyMap<string, ConversationLine>;
  nodes: ReadonlyMap<string, QuestNode>;
}

export type PlayLoad =
  | { status: "loading" }
  | { status: "failed"; retry: () => void }
  | { status: "ready"; material: PlayMaterial };

const CARD_ICONS: Record<QuestNodeKind, LucideIcon> = {
  STEP: NotebookText,
  CHOICE: Split,
  CONVERSATION: MessageSquare,
  ENDING: Flag,
};

/**
 * Plays a quest or a conversation: a dialog on larger screens, the whole
 * screen on phones. Each opening starts from the beginning, and nothing here
 * is saved.
 */
export function PlayDialog({
  projectSlug,
  title,
  load,
  open,
  onOpenChange,
}: {
  projectSlug: string;
  title: string;
  load: PlayLoad;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(44rem,calc(100dvh-4rem))] flex-col gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-0 max-sm:rounded-none max-sm:bg-background max-sm:ring-0 sm:max-w-lg"
      >
        {load.status === "ready" ? (
          <Player
            projectSlug={projectSlug}
            title={title}
            material={load.material}
            onStop={() => onOpenChange(false)}
          />
        ) : (
          <>
            <Header title={title} onStop={() => onOpenChange(false)} />
            {load.status === "failed" ? (
              <LoadFailure
                message="Couldn't load everything this needs."
                onRetry={load.retry}
              />
            ) : (
              <p className="py-24 text-center text-muted-foreground">
                Loading...
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Header({
  title,
  onStop,
  children,
}: {
  title: string;
  onStop: () => void;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b px-2">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Stop trying"
        className="size-11 text-muted-foreground sm:size-9"
        onClick={onStop}
      >
        <ArrowLeft />
      </Button>
      <DialogTitle className="min-w-0 flex-1 truncate pr-0 text-base font-semibold">
        {title}
      </DialogTitle>
      {children}
    </header>
  );
}

function Player({
  projectSlug,
  title,
  material,
  onStop,
}: {
  projectSlug: string;
  title: string;
  material: PlayMaterial;
  onStop: () => void;
}) {
  const { script } = material;
  const [state, setState] = useState(() => startPlay(script));
  const options = useMemo(() => playOptions(script, state), [script, state]);
  // What was chosen before comes last, so the ways not tried yet come first.
  const listed = [
    ...options.filter((option) => !option.chosenBefore),
    ...options.filter((option) => option.chosenBefore),
  ];
  const end = useRef<HTMLDivElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
    // The button that was pressed is gone, so focus moves to the next choice.
    if (moved.current) {
      choices.current
        ?.querySelector<HTMLElement>("button:not([aria-disabled=true])")
        ?.focus({ preventScroll: true });
    }
    moved.current = true;
  }, [state]);

  const restart = () => setState(startPlay(script));
  const { position } = state;
  return (
    <>
      <Header title={title} onStop={onStop}>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Go back one step"
          title="Go back one step"
          disabled={state.previous === null}
          className="size-11 text-muted-foreground sm:size-9"
          onClick={() => setState(goBack)}
        >
          <Undo2 />
        </Button>
        <Button variant="ghost" className="h-11 px-3 sm:h-9" onClick={restart}>
          Restart
        </Button>
      </Header>
      <div
        role="log"
        aria-label="What happened"
        className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3.5 py-4.5"
      >
        {state.transcript.map((entry, index) => (
          <Entry
            key={index}
            entry={entry}
            material={material}
            projectSlug={projectSlug}
          />
        ))}
        {position.kind === "finished" && (
          <Finished result={position.result} material={material} />
        )}
        <div ref={end} />
      </div>
      <div
        ref={choices}
        className="flex max-h-[50%] shrink-0 flex-col gap-2 overflow-y-auto border-t bg-muted/50 p-3.5"
      >
        {position.kind === "starts" && (
          <p className="text-muted-foreground">
            Nothing leads to these cards. Choose where to start.
          </p>
        )}
        {position.kind === "check" && (
          <p className="text-muted-foreground">
            Roll {checkText(material.lines.get(position.lineId))}
          </p>
        )}
        {position.kind === "decide" && (
          <p className="text-muted-foreground">
            The story doesn't say whether this is true:{" "}
            {factPhrase(position.condition)}
          </p>
        )}
        {listed.map((option) => (
          <Choice
            key={option.key}
            option={option}
            onChoose={() =>
              setState((current) =>
                choosePlayOption(script, current, option.key),
              )
            }
          />
        ))}
        {options.length > 0 && !options.some((option) => option.open) && (
          <p role="status" className="text-muted-foreground">
            Every way on is closed. Go back one step or restart.
          </p>
        )}
        {position.kind === "finished" && (
          <Button size="lg" variant="outline" onClick={restart}>
            <Play />
            Try it again
          </Button>
        )}
      </div>
    </>
  );
}

function Choice({
  option,
  onChoose,
}: {
  option: PlayOption;
  onChoose: () => void;
}) {
  const { open, unmet, chosenBefore } = option;
  const missing = unmet.filter((condition) => condition.tracked);
  const notes = unmet.filter((condition) => !condition.tracked);
  return (
    <button
      type="button"
      // It stays focusable, so what is missing can be read out.
      aria-disabled={!open}
      onClick={open ? onChoose : undefined}
      className={cn(
        "flex min-h-12 w-full shrink-0 flex-col items-start justify-center gap-0.5 rounded-[10px] border px-3.5 py-2 text-left text-[14.5px] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        open
          ? "cursor-pointer border-input bg-background hover:bg-accent"
          : "cursor-not-allowed border-dashed bg-transparent text-muted-foreground",
        chosenBefore && "text-muted-foreground",
      )}
    >
      <span className="max-w-full break-words whitespace-pre-wrap">
        {optionText(option)}
      </span>
      {missing.length > 0 && (
        <ConditionNote>
          Closed until: {missing.map(({ text }) => text).join(", ")}
        </ConditionNote>
      )}
      {notes.length > 0 && (
        <ConditionNote>
          {notes.map(({ text }) => text).join(", ")}
        </ConditionNote>
      )}
      {chosenBefore && (
        <span className="text-xs font-normal">Chosen before</span>
      )}
    </button>
  );
}

function ConditionNote({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex items-start gap-1 text-xs font-normal text-muted-foreground">
      <Lock aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span>{children}</span>
    </span>
  );
}

function Entry({
  entry,
  material,
  projectSlug,
}: {
  entry: PlayEntry;
  material: PlayMaterial;
  projectSlug: string;
}) {
  switch (entry.kind) {
    case "card": {
      const node = material.nodes.get(entry.nodeId);
      return node ? <Card node={node} projectSlug={projectSlug} /> : null;
    }
    case "line": {
      const line = material.lines.get(entry.lineId);
      const speaker = line?.speaker ?? null;
      return (
        <div className="flex gap-2.5">
          <PersonAvatar person={speaker} className="size-[30px]" />
          <div className="max-w-[80%] min-w-0">
            <p
              className={cn(
                "mb-1 text-xs text-muted-foreground",
                !line?.direction && "sr-only",
              )}
            >
              {speaker?.name ?? "Narrator"}
              {line?.direction && `, ${line.direction}`}
            </p>
            <div className="rounded-[4px_14px_14px_14px] border bg-card px-3.5 py-2.5 text-[15px] leading-[22px] break-words whitespace-pre-wrap">
              <InlineReferences projectSlug={projectSlug} text={entry.text} />
            </div>
            {entry.notes.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {entry.notes.map((note) => (
                  <FactChip key={note} kind="condition" text={note} />
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }
    case "reply":
    case "choice":
      return (
        <div className="max-w-[80%] self-end rounded-[14px_14px_4px_14px] bg-accent px-3.5 py-2.5 text-[15px] leading-[22px] break-words whitespace-pre-wrap text-accent-foreground">
          <span className="sr-only">You chose: </span>
          <InlineReferences projectSlug={projectSlug} text={entry.text} />
        </div>
      );
    case "check": {
      const passed = entry.outcome === "PASS";
      return (
        <p className="flex items-center gap-1.5 self-center text-center text-[13px] text-muted-foreground">
          <Dices aria-hidden className="size-3.5 shrink-0" />
          {passed ? "Passed" : "Failed"}:{" "}
          {checkText(material.lines.get(entry.lineId))}
        </p>
      );
    }
    case "decision":
      return (
        <p className="self-center text-center text-[13px] break-words text-muted-foreground">
          {entry.holds ? "True" : "Not true"}: {entry.text}
        </p>
      );
    case "fact":
      return (
        <FactChip
          kind="outcome"
          text={factPhrase({ ...entry, operator: "SET" })}
          className="self-center"
        />
      );
    case "ending":
      return (
        <p className="flex items-center gap-1.5 self-center text-center text-[13px] text-muted-foreground">
          <Flag aria-hidden className="size-3.5 shrink-0" />
          <span>
            Ends with{" "}
            <span className="font-semibold text-foreground">{entry.text}</span>
          </span>
        </p>
      );
  }
}

/** A card of the quest, as the person arrives at it. */
function Card({ node, projectSlug }: { node: QuestNode; projectSlug: string }) {
  const Icon = CARD_ICONS[node.kind];
  const people = node.characters.map((character) => character.name);
  const facts = [node.location?.name, ...people].filter(Boolean).join(" · ");
  return (
    <div className="rounded-xl border bg-card px-3.5 py-3">
      <h3 className="flex items-center gap-2 text-[15px]">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 break-words">
          {node.conversation?.name ?? node.title}
        </span>
      </h3>
      {node.description && (
        <ProjectReferenceMarkdown
          projectSlug={projectSlug}
          className="mt-1.5 text-sm"
        >
          {node.description}
        </ProjectReferenceMarkdown>
      )}
      {facts && <p className="mt-1.5 text-xs text-muted-foreground">{facts}</p>}
    </div>
  );
}

/** Why the play-through stopped, in words an author can act on. */
function resultText(result: PlayResult, material: PlayMaterial): string {
  const nodeName = (id: string | null) => {
    const node = material.nodes.get(id ?? "");
    return node ? (node.conversation?.name ?? node.title) : "this card";
  };
  const lineText = (id: string) => material.lines.get(id)?.text ?? "this line";
  switch (result.kind) {
    case "quest-ending":
      return "The quest ends here.";
    case "conversation-ending":
      return "The conversation ends here.";
    case "unconnected-ending":
      return `The quest doesn't say what follows “${lineText(result.lineId)}” yet.`;
    case "nothing-follows": {
      if (result.lineId === null) {
        return `Nothing follows “${nodeName(result.nodeId)}” yet.`;
      }
      const line = material.lines.get(result.lineId);
      return line?.kind === "JUMP"
        ? "The line this goes to is gone."
        : `Nothing follows “${lineText(result.lineId)}” yet.`;
    }
    case "closed":
      return `Nothing can come next until this is true: ${result.missing.join(", ")}.`;
    case "circle":
      return result.lineId === null
        ? `The quest comes back to “${nodeName(result.nodeId)}” with nothing to choose on the way, so it would go round for ever.`
        : `The conversation comes back to “${lineText(result.lineId)}” with nothing to answer on the way, so it would go round for ever.`;
    case "empty":
      return "There is nothing to try yet.";
  }
}

function Finished({
  result,
  material,
}: {
  result: PlayResult;
  material: PlayMaterial;
}) {
  return (
    <p className="self-center rounded-lg px-3 py-1 text-center text-sm text-muted-foreground">
      {resultText(result, material)}
    </p>
  );
}
