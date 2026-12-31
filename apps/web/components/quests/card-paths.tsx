"use client";

import { closestCenter, DndContext } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Plus, Trash2 } from "lucide-react";
import type {
  Quest,
  QuestFlowChange,
  QuestNode,
  QuestNodeKind,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { DropdownMenuItem } from "@loreum/ui/dropdown-menu";
import { DraftInput } from "@/components/quests/draft-fields";
import { LeadsTo, OptionFacts } from "@/components/quests/path-fields";
import type { FactsContext } from "@/components/quests/fact-uses-field";
import {
  DragHandle,
  reorderAnnouncements,
  reorderInstructions,
  RowMenu,
  SortableRow,
  useReorderSensors,
} from "@/components/storyboard/sortable";
import {
  addOption,
  cardTitle,
  conversationRows,
  isOtherwise,
  onlyPath,
  pathLabel,
  pathRows,
  reorderOptions,
  samePath,
  type PathKey,
  type PathRow,
} from "@/lib/quests/flow";
import { cn } from "@/lib/utils";

export interface CardPathsProps {
  quest: Quest;
  node: QuestNode;
  /** The path whose fields are open. */
  openPath: PathKey | null;
  onOpenPath: (path: PathKey | null) => void;
  /** False when the change can't be made. */
  onChange: (change: QuestFlowChange, done?: string) => boolean;
  onConnect: (row: PathRow, toNodeId: string | null) => void;
  onAddCard: (kind: QuestNodeKind, from: PathRow) => void;
  onAddOutcome: (nodeId: string) => void;
  readOnly: boolean;
  facts: FactsContext;
}

/** What leaves the selected card: a choice's options, or a conversation's outcomes. */
export function CardPaths(props: CardPathsProps) {
  const { quest, node, readOnly } = props;
  const rows = pathRows(quest, node.id);
  const next = onlyPath(rows);
  if (node.kind === "ENDING") return null;
  const leadsTo = next && (
    <LeadsTo
      quest={quest}
      row={next}
      onConnect={props.onConnect}
      onAddCard={props.onAddCard}
      readOnly={readOnly}
    />
  );
  if (node.kind === "STEP") return leadsTo;
  return node.kind === "CHOICE" ? (
    <Options {...props} rows={rows} />
  ) : (
    <>
      {leadsTo}
      <Outcomes
        {...props}
        rows={next ? [] : conversationRows(quest, node.id)}
      />
    </>
  );
}

/** A path's name and where it leads, which opens and closes its fields. */
function PathButton({
  quest,
  row,
  open,
  onOpenPath,
}: {
  quest: Quest;
  row: PathRow;
  open: boolean;
  onOpenPath: (path: PathKey | null) => void;
}) {
  const target = quest.nodes.find((node) => node.id === row.toNodeId);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => onOpenPath(open ? null : row)}
      className="flex min-h-10 w-full min-w-0 flex-1 items-center justify-between gap-3 rounded-md text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className={cn("min-w-0 break-words", open && "font-medium")}>
        {pathLabel(row)}
      </span>
      {!open && (
        <span
          className={cn(
            "max-w-[50%] shrink-0 truncate text-[13px]",
            target || isOtherwise(row)
              ? "text-muted-foreground"
              : "text-signal-text",
          )}
        >
          {target
            ? cardTitle(target)
            : isOtherwise(row)
              ? "Optional"
              : "Nowhere yet"}
        </span>
      )}
    </button>
  );
}

const rowClass = "rounded-lg border bg-card";

function Options({
  quest,
  node,
  rows,
  openPath,
  onOpenPath,
  onChange,
  onConnect,
  onAddCard,
  readOnly,
  facts,
}: CardPathsProps & { rows: PathRow[] }) {
  const sensors = useReorderSensors();
  const move = (movedId: string, targetId: string | undefined) => {
    const change =
      targetId === undefined
        ? null
        : reorderOptions(quest, node.id, movedId, targetId);
    if (change) onChange(change);
  };
  return (
    <section aria-label="Choices" className="space-y-2.5">
      <div className="flex min-h-8 items-center justify-between">
        <h3 className="font-sans text-[13px] font-medium tracking-normal">
          Choices
        </h3>
        {!readOnly && (
          <Button
            variant="ghost"
            onClick={() => {
              const { change, pathId } = addOption(quest, node.id);
              if (onChange(change))
                onOpenPath({ nodeId: node.id, key: pathId });
            }}
          >
            <Plus />
            Add choice
          </Button>
        )}
      </div>
      <DndContext
        id={`options-${node.id}`}
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{
          screenReaderInstructions: reorderInstructions,
          announcements: reorderAnnouncements((id) => {
            const row = rows.find((other) => other.key === id);
            return row ? pathLabel(row) : "the choice";
          }),
        }}
        onDragEnd={({ active, over }) =>
          move(String(active.id), over ? String(over.id) : undefined)
        }
      >
        <SortableContext
          items={rows.map((row) => row.key)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="space-y-2.5">
            {rows.map((row, index) => {
              const open = samePath(row, openPath);
              const name = pathLabel(row);
              const before = rows[index - 1];
              const after = rows[index + 1];
              return (
                <SortableRow
                  key={row.key}
                  id={row.key}
                  className={cn(rowClass, open && "border-primary")}
                >
                  {(handle) => (
                    <>
                      <div className="flex items-center gap-1 px-1.5">
                        <DragHandle label={`Reorder ${name}`} handle={handle} />
                        <PathButton
                          quest={quest}
                          row={row}
                          open={open}
                          onOpenPath={onOpenPath}
                        />
                        {!readOnly && (
                          <RowMenu
                            label={`Actions for ${name}`}
                            onMoveUp={
                              before && (() => move(row.key, before.key))
                            }
                            onMoveDown={
                              after && (() => move(row.key, after.key))
                            }
                          >
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => {
                                if (open) onOpenPath(null);
                                onChange(
                                  { deletePathIds: [row.key] },
                                  "Choice deleted.",
                                );
                              }}
                            >
                              <Trash2 />
                              Delete choice
                            </DropdownMenuItem>
                          </RowMenu>
                        )}
                      </div>
                      {open && (
                        <div className="space-y-2.5 px-3 pt-1 pb-3">
                          {!readOnly && (
                            <DraftInput
                              id={`label-${row.key}`}
                              label="Text"
                              value={row.label}
                              required
                              readOnly={readOnly}
                              onSave={(label) =>
                                onChange({ paths: [{ id: row.key, label }] })
                              }
                            />
                          )}
                          <OptionFacts
                            row={row}
                            onChange={(change) =>
                              onChange({
                                paths: [{ id: row.key, ...change }],
                              })
                            }
                            readOnly={readOnly}
                            context={facts}
                          />
                          <LeadsTo
                            quest={quest}
                            row={row}
                            onConnect={onConnect}
                            onAddCard={onAddCard}
                            readOnly={readOnly}
                          />
                        </div>
                      )}
                    </>
                  )}
                </SortableRow>
              );
            })}
          </ul>
        </SortableContext>
      </DndContext>
      {rows.length === 0 && (
        <p className="text-[13px] text-muted-foreground">No choices yet.</p>
      )}
    </section>
  );
}

/**
 * A conversation's outcomes. Their names and conditions belong to the
 * conversation, so only where each one leads can change here.
 */
function Outcomes({
  quest,
  node,
  rows,
  openPath,
  onOpenPath,
  onConnect,
  onAddCard,
  onAddOutcome,
  readOnly,
  facts,
}: CardPathsProps & { rows: PathRow[] }) {
  return (
    <section aria-label="Outcomes" className="space-y-2.5">
      <div className="flex min-h-8 items-center justify-between">
        <h3 className="font-sans text-[13px] font-medium tracking-normal">
          Outcomes
        </h3>
        {!readOnly && (
          <Button variant="ghost" onClick={() => onAddOutcome(node.id)}>
            <Plus />
            Add outcome
          </Button>
        )}
      </div>
      <ul className="space-y-2.5">
        {rows.map((row) => {
          const open = samePath(row, openPath);
          return (
            <li
              key={row.key}
              className={cn(rowClass, "px-3", open && "border-primary")}
            >
              <PathButton
                quest={quest}
                row={row}
                open={open}
                onOpenPath={onOpenPath}
              />
              {open && (
                <div className="space-y-2.5 pb-3">
                  <OptionFacts
                    row={row}
                    onChange={() => undefined}
                    readOnly
                    context={facts}
                  />
                  <LeadsTo
                    quest={quest}
                    row={row}
                    onConnect={onConnect}
                    onAddCard={onAddCard}
                    readOnly={readOnly}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && (
        <p className="text-[13px] text-muted-foreground">No outcomes yet.</p>
      )}
    </section>
  );
}
