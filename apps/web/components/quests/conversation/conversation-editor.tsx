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
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  Conversation,
  Quest,
  QuestEntityRef,
  StoryFact,
  StoryFactRef,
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
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { clearRecordDrafts, draftKey } from "@/lib/drafts";
import { playedAtTable } from "@/lib/members";
import { undoHistoryEntry } from "@/lib/history";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import {
  createStoryFact,
  findAgain,
  listConversations,
  partToOpen,
} from "@/lib/quests/api";
import type { QueueNotice } from "@/lib/quests/change-queue";
import {
  conversationHref,
  deleteConversation,
  fetchConversation,
  questHref,
  saveConversation,
} from "@/lib/quests/conversations-api";
import {
  isLineChange,
  typedInConversation,
  type ConversationChange,
} from "@/lib/quests/conversations-changes";
import {
  createConversationEditor,
  type ConversationEditor as ConversationEditorState,
} from "@/lib/quests/conversations-editor";
import { endingDestinations } from "@/lib/quests/conversations-links";
import {
  ancestorsOf,
  addLineChange,
  countLines,
  deletionOf,
  joinWords,
  type LinePlace,
  kindsAllowedAt,
  type LineTree,
  makeSectionChange,
  moveBesideChange,
  moveUnderChange,
  nameStartChange,
  newLineId,
  repliesAbove,
  speakersIn,
  stepLineChange,
  type Deletion,
} from "@/lib/quests/conversations-tree";
import { conversationUser, withCurrentUses } from "@/lib/quests/story-facts";
import { NO_DRAFT, openUnsavedDraft } from "@/lib/quests/unsaved-draft";
import { LiveRecordStatus } from "@/components/live/live-record";
import { useLivePage } from "@/lib/live/live-page";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";
import { PersonAvatar } from "../person-avatar";
import { TryConversation } from "../try-it/try-conversation";
import { SaveStatus } from "../save-status";
import { UnsavedChanges } from "../unsaved-changes";
import { ConversationDetailsDialog } from "./conversation-details-dialog";
import { ConversationChart } from "./conversation-chart";
import { ConversationTree } from "./conversation-tree";
import {
  ConversationProvider,
  useConversation,
  type ConversationContextValue,
  type ConversationView,
  type LinePick,
  type SpeakingCharacter,
} from "./editor-context";
import { LinePanel } from "./line-panel";
import { LINE_KINDS } from "./line-text-field";

/** How far the flowchart zooms, and by how much at a time. */
const ZOOM = { min: 0.4, max: 1.3, step: 0.15 };

/** Whether what a line is being chosen for is still there, such as after Undo. */
function stillPicking(tree: LineTree, pick: LinePick): boolean {
  switch (pick.kind) {
    case "new":
      return kindsAllowedAt(tree, pick.place).includes("JUMP");
    case "change":
      return tree.byId.get(pick.jumpId)?.kind === "JUMP";
    case "move":
      return tree.byId.get(pick.replyId)?.kind === "REPLY";
  }
}

/** Below this width the side panel is a sheet. */
const WIDE = "(min-width: 1024px)";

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
): {
  editor: ConversationEditorState;
  people: Map<string, QuestEntityRef>;
  factsById: Map<string, StoryFactRef>;
} {
  const draft = readOnly
    ? NO_DRAFT
    : openUnsavedDraft<ConversationChange>(
        draftKey(projectId, conversation.id, "lines"),
        isLineChange,
      );
  const people = new Map<string, QuestEntityRef>();
  const factsById = new Map<string, StoryFactRef>();
  const editor = createConversationEditor({
    conversation,
    lookups: {
      speakerOf: (id) => people.get(id) ?? null,
      factOf: (id) => factsById.get(id) ?? null,
    },
    draft: draft.found,
    storage: {
      save: (slug, change) => saveConversation(projectSlug, slug, change),
      undo: (entryId) => undoHistoryEntry(projectSlug, entryId),
      reload: (record) =>
        findAgain(
          record,
          (slug) => fetchConversation(projectSlug, slug),
          () => listConversations(projectSlug),
        ),
      writeDraft: draft.write,
      clearDraft: () => clearRecordDrafts([conversation.id]),
    },
  });
  return { editor, people, factsById };
}

export interface ConversationEditorProps {
  projectSlug: string;
  /** The conversation as loaded; the editor keeps later changes itself. */
  conversation: Conversation;
  /** The quests that use it, with their flowcharts. */
  quests: readonly Quest[];
  facts: readonly StoryFact[];
  characters: readonly SpeakingCharacter[];
  createCharacter: (
    name: string,
    onCreated: (character: SpeakingCharacter) => void,
  ) => void;
  /** Shows its address after a rename (see useRecordAddress). */
  followAddress: (slug: string, href: string) => void;
  onDeleted: () => void;
}

/**
 * The conversation editor: the lines as an outline or a flowchart on the left,
 * and everything about the selected line on the right, or in a sheet on small
 * screens.
 */
export function ConversationEditor({
  projectSlug,
  conversation: loaded,
  quests,
  facts: loadedFacts,
  characters,
  createCharacter,
  followAddress,
  onDeleted,
}: ConversationEditorProps) {
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const [{ editor, people, factsById }] = useState(() =>
    openSession(project.id, projectSlug, loaded, readOnly),
  );
  const snapshot = useSyncExternalStore(
    editor.subscribe,
    editor.getSnapshot,
    editor.getSnapshot,
  );
  const { tree, lines, failed, notice } = snapshot;
  const live = useLivePage<Conversation>({
    record: { model: "Conversation", id: loaded.id },
    shown: snapshot.conversation,
    // The editor shows what it reads, in turn with its own saves.
    load: editor.refresh,
    show: () => undefined,
    showsTexts: false,
  });

  const [selection, setSelection] = useState<{
    id: string | null;
    focusRequest: number;
  }>(() => {
    // A link from another page can name the line to open.
    const id = partToOpen();
    return { id, focusRequest: id === null ? 0 : 1 };
  });
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [pick, setPick] = useState<LinePick | null>(null);
  if (pick && !stillPicking(tree, pick)) setPick(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"details" | "delete" | null>(null);
  const [trying, setTrying] = useState(false);
  const [newFacts, setNewFacts] = useState<readonly StoryFact[]>([]);
  const [view, setView] = useState<ConversationView>("outline");
  // Null until the author zooms; the flowchart fits itself to the page.
  const [zoom, setZoom] = useState<number | null>(null);
  const [fittedZoom, setFittedZoom] = useState(1);
  const wide = useMediaQuery(WIDE);

  useEffect(() => {
    for (const character of characters) people.set(character.id, character);
  }, [characters, people]);
  useEffect(() => {
    for (const fact of loadedFacts) factsById.set(fact.id, fact);
  }, [loadedFacts, factsById]);

  // Leaving the page saves what is still being typed.
  useEffect(() => () => editor.leave(), [editor]);
  useUnsavedChangesGuard(failed.length > 0, editor.discardAll);

  const { name, slug } = snapshot.conversation;
  useBreadcrumbLabel(name);
  useEffect(
    () => followAddress(slug, conversationHref(projectSlug, slug)),
    [followAddress, projectSlug, slug],
  );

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

  const addCheck = (place: LinePlace) => {
    const id = editor.insert({ kind: "CHECK" }, place);
    if (id !== null) select(id, { focus: true });
  };

  const addSection = () => {
    const id = editor.insert({ kind: "SECTION" }, { parentId: null });
    if (id !== null) select(id, { focus: true });
  };

  const goTo: ConversationContextValue["goTo"] = (jump, target) => {
    editor.leave();
    const { tree: current } = editor.getSnapshot();
    const sectionId = target === "new-section" ? newLineId() : null;
    const goesToId = target === "new-section" ? sectionId! : target.lineId;
    const jumpId = jump.kind === "new" ? newLineId() : jump.jumpId;
    const section = sectionId
      ? addLineChange(
          current,
          { id: sectionId, kind: "SECTION" },
          { parentId: null },
        )
      : {};
    const jumping =
      jump.kind === "new"
        ? addLineChange(
            current,
            { id: jumpId, kind: "JUMP", goesToId },
            jump.place,
          )
        : { lines: [{ id: jumpId, goesToId }] };
    const saved = editor.change({
      lines: [...(section.lines ?? []), ...(jumping.lines ?? [])],
    });
    // A new section is named first.
    if (saved) select(sectionId ?? jumpId, { focus: true });
  };

  const goBackAt = (place: LinePlace) => {
    const { tree: current } = editor.getSnapshot();
    const from = place.parentId;
    const above = from === null ? null : repliesAbove(current, from);
    if (above) goTo({ kind: "new", place }, { lineId: above.id });
  };

  const makeSection = (lineId: string) => {
    editor.leave();
    const sectionId = newLineId();
    const change = makeSectionChange(editor.getSnapshot().tree, lineId, {
      sectionId,
      jumpId: newLineId(),
    });
    if (change && editor.change(change)) select(sectionId, { focus: true });
  };

  const nameStart = (text: string) => {
    editor.leave();
    editor.change(
      nameStartChange(editor.getSnapshot().tree, newLineId(), text),
    );
  };

  const move = useCallback(
    (lineId: string, by: -1 | 1) => {
      const current = editor.getSnapshot();
      if (current.newLineId === lineId) return;
      const change = stepLineChange(current.tree, lineId, by);
      if (change) editor.change(change);
    },
    [editor],
  );

  const moveBeside: ConversationContextValue["moveBeside"] = (
    lineId,
    besideId,
    side,
  ) => {
    editor.leave();
    const { tree: current } = editor.getSnapshot();
    const change = moveBesideChange(current, lineId, besideId, side);
    if (change) editor.change(change);
  };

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
    (next: LinePick) => {
      editor.leave();
      setSheetOpen(false);
      setPick(next);
    },
    [editor],
  );
  const finishPick = (lineId: string) => {
    if (!pick) return;
    if (pick.kind === "move") {
      const change = moveUnderChange(tree, pick.replyId, lineId);
      if (change && editor.change(change)) {
        select(pick.replyId, { focus: true });
      }
    } else {
      goTo(pick, { lineId });
    }
    setPick(null);
  };

  const selected = tree.byId.get(selection.id ?? "") ?? null;
  // A section only has a name, which is edited in place.
  const inPanel = selected?.kind === "SECTION" ? null : selected;
  useJumpFocus(
    selected?.kind === "JUMP" ? selected.id : null,
    selection.focusRequest,
  );
  useShortcuts(editor, !readOnly, pick ? () => setPick(null) : null);

  const conversation = useMemo(
    () => ({ ...snapshot.conversation, lines: [...lines] }),
    [snapshot.conversation, lines],
  );
  const facts = useMemo(
    () =>
      withCurrentUses(
        [...loadedFacts, ...newFacts],
        conversationUser(conversation),
      ),
    [loadedFacts, newFacts, conversation],
  );

  const context: ConversationContextValue = {
    projectSlug,
    editor,
    snapshot,
    readOnly,
    quests,
    facts,
    createFact: async (request) => {
      const fact = await createStoryFact(projectSlug, request);
      factsById.set(fact.id, fact);
      setNewFacts((current) => [...current, fact]);
      return fact;
    },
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
    toggleCollapsed: (lineId) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (!next.delete(lineId)) next.add(lineId);
        return next;
      }),
    pick,
    startPick,
    finishPick,
    view,
    add,
    addCheck,
    addSection,
    goBackAt,
    goTo,
    makeSection,
    nameStart,
    move,
    moveBeside,
    requestDelete,
  };

  return (
    <ConversationProvider value={context}>
      <div className="flex h-full min-h-0">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <Header
            conversation={conversation}
            onView={setView}
            zoom={zoom ?? fittedZoom}
            onZoom={setZoom}
            onTry={() => {
              editor.leave();
              setTrying(true);
            }}
            onEditDetails={() => setDialog("details")}
            onDelete={() => setDialog("delete")}
          />
          <LiveRecordStatus live={live} className="m-4 mb-0" />
          <UnsavedChanges
            groups={failed}
            typedIn={typedInConversation}
            onRetry={editor.retry}
            onDiscard={editor.discard}
          />
          {pick && (
            <div
              role="status"
              className="flex items-center gap-3 border-b bg-signal/10 px-4 py-2 text-sm md:px-7"
            >
              <span className="min-w-0 flex-1">
                {pick.kind === "move"
                  ? "Choose the line this reply answers."
                  : "Choose the line the conversation goes on from."}
              </span>
              <Button size="sm" variant="outline" onClick={() => setPick(null)}>
                Cancel
              </Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {view === "outline" ? (
              <div className="mx-auto w-full max-w-[840px] px-3 py-5 pb-24 md:px-7">
                <ConversationTree />
              </div>
            ) : (
              <ConversationChart
                zoom={zoom ?? fittedZoom}
                onFit={setFittedZoom}
              />
            )}
          </div>
          {!readOnly && <KeyHints />}
          {notice && (
            <Notice
              key={notice.id}
              notice={notice}
              onUndo={editor.undo}
              onDismiss={editor.dismissNotice}
            />
          )}
        </div>
        {wide && inPanel && panelOpen && !readOnly && !pick && (
          <aside
            aria-label="Selected line"
            className="w-[340px] shrink-0 overflow-y-auto border-l p-4.5"
          >
            <LinePanel
              key={inPanel.id}
              line={inPanel}
              onClose={() => setPanelOpen(false)}
            />
          </aside>
        )}
      </div>
      <Sheet
        open={!wide && sheetOpen && inPanel !== null}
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
          {inPanel && (
            <LinePanel
              key={inPanel.id}
              line={inPanel}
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
          onSave={editor.saveDetails}
        />
      )}
      <ConfirmDeleteDialog
        open={dialog === "delete"}
        onOpenChange={(open) => setDialog(open ? "delete" : null)}
        title={`Delete "${conversation.name}"?`}
        description="The conversation and all its lines are deleted. You can restore it from History."
        confirmLabel="Delete conversation"
        onConfirm={async () => {
          await editor.removeConversation((current) =>
            deleteConversation(projectSlug, current),
          );
          onDeleted();
        }}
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
        facts={facts}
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
          <PersonAvatar
            key={speaker.id}
            person={speaker}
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

/** Switches between the outline and the flowchart, which can be zoomed. */
function ViewControls({
  onView,
  zoom,
  onZoom,
}: {
  onView: (view: ConversationView) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  const { view } = useConversation();
  const zoomBy = (by: number) =>
    onZoom(Math.min(ZOOM.max, Math.max(ZOOM.min, zoom + by)));
  return (
    <>
      {view === "flowchart" && (
        <>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Zoom out"
            title="Zoom out"
            className="text-muted-foreground"
            disabled={zoom <= ZOOM.min}
            onClick={() => zoomBy(-ZOOM.step)}
          >
            <ZoomOut />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Zoom in"
            title="Zoom in"
            className="text-muted-foreground"
            disabled={zoom >= ZOOM.max}
            onClick={() => zoomBy(ZOOM.step)}
          >
            <ZoomIn />
          </Button>
        </>
      )}
      <ToggleGroup
        aria-label="Show the conversation as"
        variant="outline"
        spacing={0}
        value={[view]}
        onValueChange={([next]) => {
          if (next) onView(next as ConversationView);
        }}
      >
        <ToggleGroupItem value="outline">Outline</ToggleGroupItem>
        <ToggleGroupItem value="flowchart">Flowchart</ToggleGroupItem>
      </ToggleGroup>
    </>
  );
}

function Header({
  conversation,
  onView,
  zoom,
  onZoom,
  onTry,
  onEditDetails,
  onDelete,
}: {
  conversation: Conversation;
  onView: (view: ConversationView) => void;
  zoom: number;
  onZoom: (zoom: number) => void;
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
      {!readOnly && snapshot.failed.length === 0 && (
        <SaveStatus saving={snapshot.saving} />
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
        <ViewControls onView={onView} zoom={zoom} onZoom={onZoom} />
        <ShowInQuest />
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
function ShowInQuest() {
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
        Show in quest
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="lg" />}>
        <Split />
        Show in quest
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
function KeyHints() {
  return (
    <div className="hidden flex-wrap gap-x-4 gap-y-1 border-t px-7 py-2 text-xs text-muted-foreground md:flex">
      <span>
        <Key>Enter</Key> add a reply
      </span>
      <span>
        <Key>Ctrl</Key> <Key>Enter</Key> write what follows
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
  notice: QueueNotice;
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
      `${joinWords(losing)} ${losing.length === 1 ? "loses" : "lose"} the paths from the outcomes that are deleted.`,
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
