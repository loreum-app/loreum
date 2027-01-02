"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, Play, Plus, X } from "lucide-react";
import {
  QUEST_LIMITS,
  type Quest,
  type QuestFlowChange,
  type QuestNodeKind,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@loreum/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { AddCardMenu } from "@/components/quests/add-card-menu";
import { DeadEndButton, UndoButtons } from "@/components/quests/edit-buttons";
import { NewOutcomeDialog } from "@/components/quests/new-outcome-dialog";
import { PickConversationDialog } from "@/components/quests/pick-conversation-dialog";
import { QuestCardList } from "@/components/quests/quest-card-list";
import {
  CardPanel,
  QuestDetailsPanel,
  SelectedCardsPanel,
} from "@/components/quests/quest-panel";
import { QuestChip } from "@/components/quests/quest-rows";
import { TryQuest } from "@/components/quests/try-it/try-quest";
import { UnsavedChanges } from "@/components/quests/unsaved-changes";
import {
  useQuestEditor,
  type QuestEditing,
} from "@/components/quests/use-quest-editor";
import { useMediaQuery } from "@/components/timeline-chart/browser-hooks";
import { LiveRecordStatus } from "@/components/live/live-record";
import { createKnowledgeStore } from "@/lib/knowledge-store";
import { useIsMobile } from "@/hooks/use-mobile";
import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useLivePage } from "@/lib/live/live-page";
import { audienceLabel } from "@/lib/members";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import {
  conversationHref,
  createStoryFact,
  partToOpen,
  placeHref,
  questHref,
  questsHref,
} from "@/lib/quests/api";
import { typedIn } from "@/lib/quests/changes";
import {
  addCard,
  addOption,
  addOutcome,
  COLUMN_STEP,
  connect,
  deadEnds,
  freePosition,
  nextDeadEnd,
  pathRows,
  samePath,
  type PathKey,
  type PathRow,
} from "@/lib/quests/flow";
import { QUEST_STATUS_LABELS } from "@/lib/quests/list";
import {
  NOTHING_SELECTED,
  openPath,
  openPathOf,
  selectCards,
  selectPart,
  selectPath,
  toggleCards,
  type Selection,
} from "@/lib/quests/selection";
import { questUser, withCurrentUses } from "@/lib/quests/story-facts";
import { useQuestChoices } from "@/lib/quests/use-quest-choices";
import {
  confirmNavigation,
  useUnsavedChangesGuard,
} from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";

const QuestCanvas = dynamic(
  () => import("@/components/quests/canvas/quest-canvas"),
  {
    ssr: false,
    loading: () => (
      <p className="py-24 text-center text-muted-foreground">Loading...</p>
    ),
  },
);

/** The width that panelClass sets. */
const PANEL_WIDTH = 340;
const panelClass =
  "w-[340px] shrink-0 overflow-y-auto border-l bg-background p-[18px]";

/** How long a notice that needs no action stays. */
const NOTICE_MS = 6000;

/** The result of a save or an undo, over the flowchart or the list. */
function Notice({ editor }: { editor: QuestEditing }) {
  const { notice, dismissNotice, undo } = editor;
  useEffect(() => {
    if (notice?.tone !== "info") return;
    const timer = setTimeout(dismissNotice, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, dismissNotice]);
  return (
    <div className="pointer-events-none absolute inset-x-4 bottom-20 z-10 flex justify-center">
      {notice && (
        <div
          key={notice.id}
          role={notice.tone === "error" ? "alert" : "status"}
          className="pointer-events-auto flex max-w-lg items-center gap-2 rounded-xl border bg-popover py-1.5 pr-1.5 pl-3.5 text-sm text-popover-foreground shadow-lg"
        >
          <span className={notice.tone === "error" ? "text-destructive" : ""}>
            {notice.message}
          </span>
          {notice.canUndo && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                dismissNotice();
                undo();
              }}
            >
              Undo
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss"
            onClick={dismissNotice}
          >
            <X />
          </Button>
        </div>
      )}
    </div>
  );
}

/** A card waiting for its conversation to be picked. */
interface PendingCard {
  /** The path that leads to it. */
  from?: PathRow;
  /** The exact place the person chose. */
  at?: { x: number; y: number };
  /** Without a chosen place, where to look for a free one: beside the path's card unless given. */
  near?: { x: number; y: number };
}

/** Edits one quest: its flowchart, or the same cards as a list, and a panel. */
export function QuestEditor({
  initial,
  followAddress,
}: {
  initial: Quest;
  /** Shows the quest's address after a rename (see useRecordAddress). */
  followAddress: (slug: string, href: string) => void;
}) {
  const router = useRouter();
  const { project } = useProject();
  const readOnly = useWorldReadOnly();
  const mobile = useIsMobile();
  // Below this the panel covers part of the flowchart.
  const wide = useMediaQuery("(min-width: 1280px)");
  const projectSlug = project.slug;
  const choices = useQuestChoices(projectSlug);
  const editor = useQuestEditor({
    projectId: project.id,
    projectSlug,
    readOnly,
    initial,
    lookups: choices.lookups,
  });
  const { quest, change, undo, redo } = editor;
  const live = useLivePage<Quest>({
    record: { model: "Quest", id: initial.id },
    shown: editor.saved,
    // The editor shows what it reads, in turn with its own saves.
    load: editor.refresh,
    show: () => undefined,
    showsTexts: false,
  });
  const [knowledge] = useState(() =>
    createKnowledgeStore(projectSlug, "quest", initial.id),
  );
  const { unsaved: unsavedKnowledge } = useSyncExternalStore(
    knowledge.subscribe,
    knowledge.getState,
    knowledge.getState,
  );
  const [view, setView] = useState<"flowchart" | "list">("flowchart");
  const listed = mobile || view === "list";
  // A link from another page can name the card or path to open.
  const [opened] = useState(() => selectPart(initial, partToOpen()));
  const [selection, setSelection] = useState<Selection>(
    opened?.selection ?? NOTHING_SELECTED,
  );
  const [reveal, setReveal] = useState<{ nodeId: string } | null>(opened);
  const [newCardId, setNewCardId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCard | null>(null);
  /** The conversation card that a new outcome is being named for. */
  const [naming, setNaming] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);

  const { slug } = quest;
  useBreadcrumbLabel(quest.name);
  useEffect(
    () => followAddress(slug, questHref(projectSlug, slug)),
    [followAddress, projectSlug, slug],
  );
  useUnsavedChangesGuard(
    editor.failed.length > 0 || unsavedKnowledge !== null,
    () => {
      editor.discardAll();
      knowledge.discard();
    },
  );

  const changeFlow = useCallback(
    (flow: QuestFlowChange, done?: string) =>
      change({ kind: "flow", flow }, done),
    [change],
  );
  const connectPath = useCallback(
    (row: PathRow, toNodeId: string | null) =>
      changeFlow(connect(row, toNodeId)),
    [changeFlow],
  );

  const place = (
    kind: QuestNodeKind,
    where: PendingCard,
    conversationId?: string,
  ) => {
    const { from } = where;
    const source = quest.nodes.find((node) => node.id === from?.nodeId);
    const near = where.near ?? {
      x: (source?.x ?? 0) + COLUMN_STEP,
      y: source?.y ?? 0,
    };
    const added = addCard({
      kind,
      ...(where.at ?? freePosition(quest, near)),
      conversationId,
      from,
    });
    if (!changeFlow(added.change)) return;
    setSelection({ kind: "cards", ids: [added.nodeId], openPath: null });
    setNewCardId(added.nodeId);
    setReveal({ nodeId: added.nodeId });
  };
  const add = (kind: QuestNodeKind, where: PendingCard) =>
    kind === "CONVERSATION" ? setPending(where) : place(kind, where);
  const addNext = (
    kind: QuestNodeKind,
    from: PathRow,
    at?: { x: number; y: number },
  ) => add(kind, { from, at });
  /** From the list, where no place on the flowchart is in view. */
  const addAtEnd = (kind: QuestNodeKind) =>
    add(kind, {
      near: {
        x: Math.max(-COLUMN_STEP, ...quest.nodes.map((n) => n.x)) + COLUMN_STEP,
        y: quest.nodes.length ? Math.min(...quest.nodes.map((n) => n.y)) : 0,
      },
    });

  const nowhere = useMemo(() => deadEnds(quest), [quest]);
  const open = openPathOf(selection);
  const showDeadEnd = () => {
    const next = nextDeadEnd(quest, open);
    if (!next) return;
    setSelection(openPath(next));
    setReveal({ nodeId: next.nodeId });
  };
  const showPart = (partId: string) => {
    const part = selectPart(quest, partId);
    if (!part) return;
    setSelection(part.selection);
    setReveal(part);
  };

  // An undo can remove a card that is still selected.
  const selectedCards = quest.nodes.filter((node) =>
    selection.kind === "cards"
      ? selection.ids.includes(node.id)
      : selection.kind === "path" && selection.path.nodeId === node.id,
  );
  const clear = useCallback(
    () =>
      setSelection((current) =>
        current.kind === "details" ? current : NOTHING_SELECTED,
      ),
    [],
  );
  const pickCard = useCallback(
    (id: string) =>
      setSelection((current) =>
        current.kind === "cards" && current.ids.includes(id)
          ? current
          : selectCards(current, [id]),
      ),
    [],
  );
  const openConversation = (conversationSlug: string) =>
    confirmNavigation(() =>
      router.push(conversationHref(projectSlug, conversationSlug)),
    );
  const addChoice = (nodeId: string) => {
    const { change: added, pathId } = addOption(quest, nodeId);
    if (changeFlow(added)) setSelection(openPath({ nodeId, key: pathId }));
  };
  /** Asks for a name, or opens a conversation where the place is a choice. */
  const startOutcome = useCallback(
    (nodeId: string) => {
      const conversation = quest.nodes.find(
        (node) => node.id === nodeId,
      )?.conversation;
      if (!conversation) return;
      const {
        slug: conversationSlug,
        takesOutcomes,
        openLineId,
      } = conversation;
      if (takesOutcomes) {
        setNaming(nodeId);
        return;
      }
      const href = openLineId
        ? placeHref(projectSlug, {
            kind: "conversation",
            slug: conversationSlug,
            part: { id: openLineId },
          })
        : conversationHref(projectSlug, conversationSlug);
      confirmNavigation(() => router.push(href));
    },
    [quest.nodes, projectSlug, router],
  );
  const close = () => setSelection(NOTHING_SELECTED);
  const deleteCards = () => {
    changeFlow(
      { deleteNodeIds: selectedCards.map((node) => node.id) },
      selectedCards.length === 1
        ? "Card deleted."
        : `${selectedCards.length} cards deleted.`,
    );
    close();
  };
  /** Delete on the flowchart: the selected cards, or the selected line. */
  const deleteSelected = () => {
    if (selection.kind === "path") {
      const row = pathRows(quest, selection.path.nodeId).find((other) =>
        samePath(other, selection.path),
      );
      if (row && row.toNodeId !== null) {
        changeFlow(connect(row, null), "Path disconnected.");
        close();
      }
    } else if (selectedCards.length > 0) {
      deleteCards();
    }
  };

  useEffect(() => {
    if (readOnly) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      // Text being typed has its own undo.
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input, textarea, [contenteditable=true], [role=dialog], [role=menu]",
        )
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z") (event.shiftKey ? redo : undo)();
      else if (key === "y") redo();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [readOnly, undo, redo]);

  const facts = useMemo(
    () => withCurrentUses(choices.facts ?? [], questUser(quest)),
    [choices.facts, quest],
  );

  const card = selectedCards.length === 1 ? selectedCards[0] : undefined;
  let panel: React.ReactNode = null;
  if (selection.kind === "details") {
    panel = (
      <QuestDetailsPanel
        projectSlug={projectSlug}
        worldKind={project.kind}
        quest={quest}
        knowledge={knowledge}
        choices={choices}
        readOnly={readOnly}
        onChange={(details) => change({ kind: "details", details })}
        onDelete={async () => {
          await editor.remove();
          router.push(questsHref(projectSlug));
        }}
        onClose={close}
      />
    );
  } else if (card) {
    panel = (
      <CardPanel
        key={card.id}
        quest={quest}
        node={card}
        focusTitle={newCardId === card.id}
        openPath={open}
        onOpenPath={(path: PathKey | null) =>
          setSelection(
            path
              ? openPath(path)
              : { kind: "cards", ids: [card.id], openPath: null },
          )
        }
        onChange={changeFlow}
        onConnect={connectPath}
        onAddCard={addNext}
        onAddOutcome={startOutcome}
        onDelete={deleteCards}
        onClose={close}
        readOnly={readOnly}
        choices={choices}
        facts={{
          projectSlug,
          recordId: quest.id,
          facts,
          complete: choices.facts !== null,
          onShowPart: showPart,
          createFact: async (request) => {
            const fact = await createStoryFact(projectSlug, request);
            choices.addFact(fact);
            return fact;
          },
        }}
      />
    );
  } else if (selectedCards.length > 1) {
    panel = (
      <SelectedCardsPanel
        count={selectedCards.length}
        onDelete={deleteCards}
        onClose={close}
        readOnly={readOnly}
      />
    );
  }

  const audience = audienceLabel(project.kind);
  const full = quest.nodes.length >= QUEST_LIMITS.nodes;
  const detailsButton = (
    <Button
      variant="outline"
      aria-pressed={selection.kind === "details"}
      onClick={() => setSelection({ kind: "details" })}
    >
      Quest details
    </Button>
  );

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 md:px-5 md:py-3">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Back to quests"
            className="-ml-2 md:hidden"
            nativeButton={false}
            render={<Link href={questsHref(projectSlug)} />}
          >
            <ArrowLeft />
          </Button>
          <h1 className="min-w-0 truncate text-base md:text-[22px]">
            {quest.name}
          </h1>
          <div className="hidden gap-3 md:flex">
            <QuestChip>{QUEST_STATUS_LABELS[quest.status]}</QuestChip>
            <QuestChip>
              {quest.shownToPlayers ? (
                <Eye aria-hidden />
              ) : (
                <EyeOff aria-hidden />
              )}
              {quest.shownToPlayers ? "Shown to" : "Hidden from"} {audience}
            </QuestChip>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {!mobile && (
              <>
                <ToggleGroup
                  aria-label="Show the quest as"
                  variant="outline"
                  spacing={0}
                  value={[view]}
                  onValueChange={([next]) => {
                    if (next) setView(next as typeof view);
                  }}
                >
                  <ToggleGroupItem value="flowchart">Flowchart</ToggleGroupItem>
                  <ToggleGroupItem value="list">List</ToggleGroupItem>
                </ToggleGroup>
                {detailsButton}
              </>
            )}
            <Button onClick={() => setTrying(true)}>
              <Play />
              Try it
            </Button>
          </div>
        </div>
        <LiveRecordStatus live={live} className="m-4 mb-0" />
        <UnsavedChanges
          groups={editor.failed}
          typedIn={typedIn}
          onRetry={editor.retry}
          onDiscard={editor.discard}
        />
        <div className="relative min-h-0 flex-1">
          {listed ? (
            <div className="h-full overflow-y-auto px-3.5 py-3.5 md:px-5">
              <div className="mx-auto max-w-2xl">
                <div className="mb-3.5 flex flex-wrap items-center gap-2">
                  {mobile && detailsButton}
                  {!readOnly && (
                    <>
                      <AddCardMenu
                        trigger={
                          <Button variant="outline" disabled={full}>
                            <Plus />
                            Add card
                          </Button>
                        }
                        onAdd={addAtEnd}
                      />
                      <div className="ml-auto flex items-center">
                        <UndoButtons editor={editor} />
                      </div>
                    </>
                  )}
                  <DeadEndButton
                    count={nowhere.length}
                    onShowNext={showDeadEnd}
                    className="h-8 w-full justify-center sm:w-auto"
                  />
                </div>
                {quest.nodes.length === 0 ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">
                    This quest has no cards yet.
                  </p>
                ) : (
                  <QuestCardList
                    quest={quest}
                    selectedIds={selectedCards.map((node) => node.id)}
                    onOpenCard={(id) =>
                      setSelection((current) => selectCards(current, [id]))
                    }
                    onOpenPath={(path) => setSelection(openPath(path))}
                  />
                )}
              </div>
            </div>
          ) : (
            <QuestCanvas
              quest={quest}
              selection={selection}
              readOnly={readOnly}
              editor={editor}
              onToggleCards={(changes) =>
                setSelection((current) => toggleCards(current, changes))
              }
              onPickCard={pickCard}
              onOpenConversation={openConversation}
              onAddOption={addChoice}
              onAddOutcome={startOutcome}
              onSelectPath={(path) =>
                setSelection((current) => selectPath(current, path))
              }
              onOpenPath={(path) => setSelection(openPath(path))}
              onClear={clear}
              onDelete={deleteSelected}
              onChange={changeFlow}
              onConnect={connectPath}
              onAddAt={(kind, at) => add(kind, { at })}
              onAddNear={(kind, near) => add(kind, { near })}
              onAddNext={addNext}
              deadEndCount={nowhere.length}
              onShowDeadEnd={showDeadEnd}
              reveal={reveal}
              coveredWidth={panel && !wide ? PANEL_WIDTH : 0}
            />
          )}
          <Notice editor={editor} />
          {panel && !mobile && !wide && (
            <aside
              aria-label="Selected"
              className={cn(
                panelClass,
                "absolute inset-y-0 right-0 z-20 shadow-xl",
              )}
            >
              {panel}
            </aside>
          )}
        </div>
      </div>
      {panel && wide && (
        <aside aria-label="Selected" className={panelClass}>
          {panel}
        </aside>
      )}
      {mobile && (
        <Sheet open={panel !== null} onOpenChange={(next) => !next && close()}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="max-h-[85svh] gap-0 overflow-y-auto rounded-t-2xl p-4 pb-8"
          >
            <SheetTitle className="sr-only">
              {selection.kind === "details" ? "Quest details" : "Card"}
            </SheetTitle>
            {panel}
          </SheetContent>
        </Sheet>
      )}
      <PickConversationDialog
        open={pending !== null}
        onOpenChange={(next) => !next && setPending(null)}
        projectSlug={projectSlug}
        choices={choices}
        onPick={(conversationId) => {
          if (pending) place("CONVERSATION", pending, conversationId);
        }}
      />
      <NewOutcomeDialog
        open={naming !== null}
        onOpenChange={(next) => !next && setNaming(null)}
        onAdd={(name) => {
          if (naming === null) return;
          const { change: added, endingLineId } = addOutcome(
            quest,
            naming,
            name,
          );
          if (changeFlow(added))
            setSelection(openPath({ nodeId: naming, key: endingLineId }));
          setNaming(null);
        }}
      />
      <TryQuest
        projectSlug={projectSlug}
        quest={quest}
        open={trying}
        onOpenChange={setTrying}
      />
    </div>
  );
}
