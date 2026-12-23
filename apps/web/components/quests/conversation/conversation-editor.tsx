"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  MoreHorizontal,
  Pencil,
  Play,
  Redo2,
  Split,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import type {
  Conversation,
  Quest,
  QuestEntityRef,
  QuestPhrase,
  UpdateConversationRequest,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@loreum/ui/sheet";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { clearDraft, draftKey, readDraft, writeDraft } from "@/lib/drafts";
import { playedAtTable } from "@/lib/members";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import {
  fetchConversation,
  questHref,
  saveLines,
  undoHistoryEntry,
  updateConversation,
} from "@/lib/quests/conversations-api";
import {
  createConversationEditor,
  isLineChanges,
  type ConversationEditor as ConversationEditorState,
  type EditorNotice,
} from "@/lib/quests/conversations-editor";
import {
  currentPhrases,
  endingDestinations,
} from "@/lib/quests/conversations-links";
import {
  ancestorsOf,
  childrenOf,
  countLines,
  deletionOf,
  joinWords,
  moveLineChange,
  speakersIn,
  type Deletion,
} from "@/lib/quests/conversations-tree";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";
import { SpeakerAvatar } from "../speaker-avatar";
import { TryConversation } from "../try-it/try-conversation";
import { ConversationDetailsDialog } from "./conversation-details-dialog";
import { ConversationTree } from "./conversation-tree";
import {
  ConversationProvider,
  useConversation,
  type ConversationContextValue,
  type JumpPick,
  type SpeakingCharacter,
} from "./editor-context";
import { LinePanel } from "./line-panel";
import { LINE_KINDS } from "./line-text-field";

/** Below this width the side panel is a sheet. */
const WIDE = "(min-width: 1024px)";

/** An open conversation: its editor, and what the editor looks up as it saves. */
interface Session {
  editor: ConversationEditorState;
  people: Map<string, QuestEntityRef>;
  /** Renames the conversation, and saves to its new address from then on. */
  rename: (change: UpdateConversationRequest) => Promise<Conversation>;
}

/**
 * Starts an editor that saves to the API and keeps unsaved changes in this
 * browser. It has no ties to a component, so its saves finish after the page
 * closes.
 */
function openSession(
  projectId: string,
  projectSlug: string,
  conversation: Conversation,
  readOnly: boolean,
): Session {
  const key = draftKey(projectId, conversation.id, "lines");
  const draft = readOnly ? undefined : readDraft(key);
  const people = new Map<string, QuestEntityRef>();
  let slug = conversation.slug;
  const editor = createConversationEditor({
    conversation,
    speakerOf: (id) => people.get(id) ?? null,
    draft: isLineChanges(draft) ? draft : undefined,
    storage: {
      saveLines: (change) => saveLines(projectSlug, slug, change),
      undo: (entryId) => undoHistoryEntry(projectSlug, entryId),
      reload: () => fetchConversation(projectSlug, slug),
      writeDraft: (changes) => writeDraft(key, changes),
      clearDraft: () => clearDraft(key),
    },
  });
  const rename = async (change: UpdateConversationRequest) => {
    editor.leave();
    // The saves waiting go to the address the conversation has now.
    await editor.idle();
    const saved = await updateConversation(projectSlug, slug, change);
    slug = saved.slug;
    editor.replaceSaved(saved);
    return saved;
  };
  return { editor, people, rename };
}

export interface ConversationEditorProps {
  projectSlug: string;
  /** The conversation as loaded; the editor keeps later changes itself. */
  conversation: Conversation;
  /** The quests that use it, with their flowcharts. */
  quests: readonly Quest[];
  phrases: readonly QuestPhrase[];
  characters: readonly SpeakingCharacter[];
  createCharacter: (
    name: string,
    onCreated: (character: SpeakingCharacter) => void,
  ) => void;
  /** Its name was saved, which can change its address. */
  onRenamed: (conversation: Conversation) => void;
  onDelete: () => Promise<void>;
}

/**
 * The conversation editor: the lines as a script on the left, and everything
 * about the selected line on the right, or in a sheet on small screens.
 */
export function ConversationEditor({
  projectSlug,
  conversation: loaded,
  quests,
  phrases: loadedPhrases,
  characters,
  createCharacter,
  onRenamed,
  onDelete,
}: ConversationEditorProps) {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const [{ editor, people, rename }] = useState(() =>
    openSession(project.id, projectSlug, loaded, readOnly),
  );
  const snapshot = useSyncExternalStore(
    editor.subscribe,
    editor.getSnapshot,
    editor.getSnapshot,
  );
  const { tree, lines, failed, notice } = snapshot;

  const [selection, setSelection] = useState<{
    id: string | null;
    focusRequest: number;
  }>({ id: null, focusRequest: 0 });
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [pick, setPick] = useState<JumpPick | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"details" | "delete" | null>(null);
  const [trying, setTrying] = useState(false);
  const wide = useMediaQuery(WIDE);

  useEffect(() => {
    for (const character of characters) people.set(character.id, character);
  }, [characters, people]);

  // Leaving the page saves what is still being typed.
  useEffect(() => () => editor.leave(), [editor]);
  useUnsavedChangesGuard(failed !== null, editor.discardFailed);

  /** Shows the replies above a line, and the line's own while it is new. */
  const expandTo = useCallback(
    (lineId: string) => {
      const above = ancestorsOf(editor.getSnapshot().tree, lineId);
      setCollapsed((current) =>
        above.some((line) => current.has(line.id))
          ? new Set(
              [...current].filter((id) => !above.some((l) => l.id === id)),
            )
          : current,
      );
    },
    [editor],
  );

  const select = useCallback(
    (lineId: string | null, { focus = false } = {}) => {
      const typingElsewhere = editor.getTyping()?.lineId !== lineId;
      const { newLineId } = editor.getSnapshot();
      if (typingElsewhere && newLineId !== lineId) editor.leave();
      if (lineId !== null) expandTo(lineId);
      setPanelOpen(true);
      setSelection((current) => ({
        id: lineId,
        focusRequest: focus ? current.focusRequest + 1 : 0,
      }));
    },
    [editor, expandTo],
  );

  const add = useCallback(
    (...args: Parameters<ConversationContextValue["add"]>) => {
      const id = editor.addLine(...args);
      if (id !== null) select(id, { focus: true });
    },
    [editor, select],
  );

  const move = useCallback(
    (lineId: string, by: -1 | 1) => {
      const current = editor.getSnapshot();
      const line = current.tree.byId.get(lineId);
      if (!line || current.newLineId === lineId) return;
      const siblings = childrenOf(current.tree, line.parentId);
      const change = moveLineChange(
        current.tree,
        lineId,
        siblings.indexOf(line) + by,
      );
      if (change) editor.change(change);
    },
    [editor],
  );

  const remove = useCallback(
    (lineId: string) => {
      const parentId = tree.byId.get(lineId)?.parentId ?? null;
      editor.remove(lineId);
      setSheetOpen(false);
      select(parentId, { focus: wide });
    },
    [editor, select, tree, wide],
  );

  const requestDelete = (lineId: string) => {
    const deletion = deletionOf(tree, lineId);
    const alone =
      deletion.ids.size === 1 &&
      questsLosingPaths(quests, loaded.id, deletion).length === 0;
    if (alone) remove(lineId);
    else setDeleting(lineId);
  };

  const startPick = useCallback(
    (next: JumpPick) => {
      editor.leave();
      setSheetOpen(false);
      setPick(next);
    },
    [editor],
  );
  const finishPick = (lineId: string) => {
    if (!pick) return;
    if (pick.kind === "new") {
      select(editor.addJump(pick.place, lineId), { focus: true });
    } else {
      editor.update(pick.jumpId, { goesToId: lineId });
      select(pick.jumpId, { focus: true });
    }
    setPick(null);
  };

  const selected = tree.byId.get(selection.id ?? "") ?? null;
  useJumpFocus(
    selected?.kind === "JUMP" ? selected.id : null,
    selection.focusRequest,
  );
  useShortcuts(editor, !readOnly, pick ? () => setPick(null) : null);

  const conversation = useMemo(
    () => ({ ...snapshot.conversation, lines: [...lines] }),
    [snapshot.conversation, lines],
  );
  const phrases = useMemo(
    () => currentPhrases(loadedPhrases, conversation),
    [loadedPhrases, conversation],
  );

  const saveDetails = async (change: UpdateConversationRequest) =>
    onRenamed(await rename(change));

  const context: ConversationContextValue = {
    projectSlug,
    editor,
    snapshot,
    readOnly,
    quests,
    phrases,
    characters,
    createCharacter: (name, onCreated) =>
      createCharacter(name, (character) => {
        people.set(character.id, character);
        onCreated(character.id);
      }),
    selectedId: selected?.id ?? null,
    focusRequest: selection.focusRequest,
    select,
    detailsInSheet: !wide,
    openDetails: () => setSheetOpen(true),
    collapsed,
    toggleCollapsed: (replyId) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (!next.delete(replyId)) next.add(replyId);
        return next;
      }),
    pick,
    startPick,
    finishPick,
    add,
    move,
    requestDelete,
  };

  return (
    <ConversationProvider value={context}>
      <div className="flex h-full min-h-0">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <Header
            conversation={conversation}
            onTry={() => {
              editor.leave();
              setTrying(true);
            }}
            onEditDetails={() => setDialog("details")}
            onDelete={() => setDialog("delete")}
          />
          {failed && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 border-b border-destructive/40 px-4 py-2 text-sm text-destructive md:px-7"
            >
              <span className="min-w-0 flex-1">{failed.message}</span>
              <Button size="sm" variant="outline" onClick={editor.retry}>
                Save them again
              </Button>
              <Button size="sm" variant="ghost" onClick={editor.discardFailed}>
                Discard them
              </Button>
            </div>
          )}
          {pick && (
            <div
              role="status"
              className="flex items-center gap-3 border-b bg-signal/10 px-4 py-2 text-sm md:px-7"
            >
              <span className="min-w-0 flex-1">
                Choose the line the conversation goes on from.
              </span>
              <Button size="sm" variant="outline" onClick={() => setPick(null)}>
                Cancel
              </Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-[840px] px-3 py-5 pb-24 md:px-7">
              <ConversationTree />
            </div>
          </div>
          {!readOnly && <KeyHints onNewLine={snapshot.newLineId !== null} />}
          {notice && (
            <Notice
              key={notice.id}
              notice={notice}
              onUndo={editor.undo}
              onDismiss={editor.dismissNotice}
            />
          )}
        </div>
        {wide && selected && panelOpen && !readOnly && !pick && (
          <aside
            aria-label="Selected line"
            className="w-[340px] shrink-0 overflow-y-auto border-l p-4.5"
          >
            <LinePanel
              key={selected.id}
              line={selected}
              onClose={() => setPanelOpen(false)}
            />
          </aside>
        )}
      </div>
      <Sheet
        open={!wide && sheetOpen && selected !== null}
        onOpenChange={setSheetOpen}
      >
        <SheetContent
          side="bottom"
          className="max-h-[85svh] overflow-y-auto rounded-t-xl p-4 pt-3"
          showCloseButton={false}
        >
          <SheetTitle className="sr-only">Selected line</SheetTitle>
          <SheetDescription className="sr-only">
            Its speaker, text, and conditions.
          </SheetDescription>
          {selected && (
            <LinePanel
              key={selected.id}
              line={selected}
              onClose={() => setSheetOpen(false)}
            />
          )}
        </SheetContent>
      </Sheet>
      {dialog === "details" && (
        <ConversationDetailsDialog
          projectSlug={projectSlug}
          conversation={snapshot.conversation}
          onClose={() => setDialog(null)}
          onSave={saveDetails}
        />
      )}
      <ConfirmDeleteDialog
        open={dialog === "delete"}
        onOpenChange={(open) => setDialog(open ? "delete" : null)}
        title={`Delete "${conversation.name}"?`}
        description="The conversation and all its lines are deleted. You can restore it from History."
        confirmLabel="Delete conversation"
        onConfirm={onDelete}
      />
      <DeleteLineDialog
        lineId={deleting}
        conversationId={loaded.id}
        quests={quests}
        onClose={() => setDeleting(null)}
        onDelete={remove}
      />
      <TryConversation
        projectSlug={projectSlug}
        conversation={conversation}
        phrases={phrases}
        open={trying}
        onOpenChange={setTrying}
      />
    </ConversationProvider>
  );
}

/** Moves focus to a jump, which has no text field to take it. */
function useJumpFocus(jumpId: string | null, focusRequest: number) {
  useEffect(() => {
    if (jumpId === null || focusRequest === 0) return;
    document
      .querySelector<HTMLElement>(`[data-line-row="${CSS.escape(jumpId)}"]`)
      ?.focus();
  }, [jumpId, focusRequest]);
}

/**
 * Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) undo and redo, except in text fields,
 * which keep their own undo. Escape stops choosing a jump's line.
 */
function useShortcuts(
  editor: ConversationEditorState,
  enabled: boolean,
  cancelPick: (() => void) | null,
) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && cancelPick) {
        cancelPick();
        return;
      }
      const target = event.target as HTMLElement | null;
      const inText = target?.closest?.(
        "input, textarea, select, [contenteditable='true'], [role=dialog]",
      );
      if (!(event.ctrlKey || event.metaKey) || inText) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        editor.undo();
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        editor.redo();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [editor, enabled, cancelPick]);
}

/** Who talks: "Odo Fenn, Sable Orr, and the party". */
function Speakers() {
  const { snapshot } = useConversation();
  const { project } = useProject();
  const speakers = useMemo(() => speakersIn(snapshot.tree), [snapshot.tree]);
  const names = speakers.map((speaker) => speaker.name);
  const audience = playedAtTable(project.kind) ? "the party" : "the player";
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
      <span className="flex -space-x-1.5">
        {speakers.slice(0, 4).map((speaker) => (
          <SpeakerAvatar
            key={speaker.id}
            speaker={speaker}
            className="size-[22px] text-[9px]"
          />
        ))}
      </span>
      {names.length > 0 && (
        <span className="min-w-0 break-words">
          {joinWords([...names, audience])}
        </span>
      )}
    </span>
  );
}

function Header({
  conversation,
  onTry,
  onEditDetails,
  onDelete,
}: {
  conversation: Conversation;
  onTry: () => void;
  onEditDetails: () => void;
  onDelete: () => void;
}) {
  const { editor, snapshot, readOnly } = useConversation();
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 md:px-7">
      <h1 className="min-w-0 text-[22px] leading-7 break-words">
        {conversation.name}
      </h1>
      <Speakers />
      {snapshot.saving && (
        <span className="text-xs text-muted-foreground">Saving...</span>
      )}
      <div className="flex flex-wrap items-center gap-1 max-sm:w-full sm:ml-auto sm:gap-1.5">
        {!readOnly && (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Conversation actions"
                    className="text-muted-foreground"
                  />
                }
              >
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={onEditDetails}>
                  <Pencil />
                  Name and notes
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={onDelete}>
                  <Trash2 />
                  Delete conversation
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Undo"
              title="Undo"
              className="text-muted-foreground"
              disabled={!snapshot.canUndo}
              onClick={editor.undo}
            >
              <Undo2 />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Redo"
              title="Redo"
              className="text-muted-foreground"
              disabled={!snapshot.canRedo}
              onClick={editor.redo}
            >
              <Redo2 />
            </Button>
          </>
        )}
        <ShowInFlowchart />
        <Button
          size="lg"
          className="max-sm:ml-auto"
          onClick={onTry}
          disabled={snapshot.lines.length === 0}
        >
          <Play />
          Try it
        </Button>
      </div>
    </header>
  );
}

/** A link to the quest's flowchart, or a menu when several quests use it. */
function ShowInFlowchart() {
  const { projectSlug, snapshot } = useConversation();
  const { quests } = snapshot.conversation;
  const [only, ...others] = quests;
  if (!only) return null;
  if (others.length === 0) {
    return (
      <Link
        href={questHref(projectSlug, only.slug)}
        className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
      >
        <Split />
        Show in flowchart
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="lg" />}>
        <Split />
        Show in flowchart
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {quests.map((quest) => (
          <DropdownMenuItem
            key={quest.id}
            render={<Link href={questHref(projectSlug, quest.slug)} />}
          >
            {quest.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border bg-card px-1 font-mono text-[11px] text-foreground">
      {children}
    </kbd>
  );
}

/** The keys that write a conversation, for people with a keyboard. */
function KeyHints({ onNewLine }: { onNewLine: boolean }) {
  return (
    <div className="hidden flex-wrap gap-x-4 gap-y-1 border-t px-7 py-2 text-xs text-muted-foreground md:flex">
      <span>
        <Key>Enter</Key>{" "}
        {onNewLine ? "next, or change what an empty line is" : "next line"}
      </span>
      <span>
        <Key>Ctrl</Key> <Key>Enter</Key> another reply
      </span>
      <span>
        <Key>Shift</Key> <Key>Enter</Key> line break
      </span>
      <span>
        <Key>Alt</Key> <Key>↑</Key> <Key>↓</Key> move a reply
      </span>
      <span>
        <Key>Esc</Key> stop typing
      </span>
    </div>
  );
}

function Notice({
  notice,
  onUndo,
  onDismiss,
}: {
  notice: EditorNotice;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 6000);
    return () => clearTimeout(timer);
  }, [onDismiss]);
  const isError = notice.tone === "error";
  return (
    <div
      role={isError ? "alert" : "status"}
      className={cn(
        "absolute bottom-12 left-4 z-30 flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg md:left-7",
        isError && "border-destructive/40 text-destructive",
      )}
    >
      <span>{notice.message}</span>
      {notice.canUndo && (
        <Button size="xs" variant="outline" onClick={onUndo}>
          Undo
        </Button>
      )}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <X />
      </Button>
    </div>
  );
}

/** The quests with a path from an ending the deletion takes. */
function questsLosingPaths(
  quests: readonly Quest[],
  conversationId: string,
  deletion: Deletion,
): string[] {
  const names = [...deletion.ids].flatMap((id) =>
    endingDestinations(quests, conversationId, id)
      .filter((destination) => destination.node !== null)
      .map((destination) => destination.quest.name),
  );
  return [...new Set(names)];
}

/** Asks before a branch is deleted, and says how much goes. */
function DeleteLineDialog({
  lineId,
  conversationId,
  quests,
  onClose,
  onDelete,
}: {
  lineId: string | null;
  conversationId: string;
  quests: readonly Quest[];
  onClose: () => void;
  onDelete: (lineId: string) => void;
}) {
  const { snapshot } = useConversation();
  const line = snapshot.tree.byId.get(lineId ?? "");
  if (!line) return null;
  const deletion = deletionOf(snapshot.tree, line.id);
  const { under, jumpsHere } = deletion;
  const underIt = countLines(under);
  const losing = questsLosingPaths(quests, conversationId, deletion);
  const sentences = [
    underIt && `Everything under it is deleted too: ${underIt}.`,
    jumpsHere > 0 &&
      `${jumpsHere} ${jumpsHere === 1 ? "jump" : "jumps"} from elsewhere to what is deleted ${jumpsHere === 1 ? "is" : "are"} also deleted.`,
    losing.length > 0 &&
      `${joinWords(losing)} ${losing.length === 1 ? "loses" : "lose"} the paths from the endings that are deleted.`,
  ].filter(Boolean);
  return (
    <ConfirmDeleteDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Delete this ${LINE_KINDS[line.kind].name.toLowerCase()}?`}
      description={sentences.join(" ")}
      onConfirm={async () => onDelete(line.id)}
    />
  );
}
