"use client";

import { useState } from "react";
import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Plus, Trash2 } from "lucide-react";
import {
  PLOT_STRUCTURE_LIMITS,
  type PlotBeat,
  type PlotStructure,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { DropdownMenuItem } from "@loreum/ui/dropdown-menu";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import {
  INVALID_POSITION,
  percentInput,
  positionFrom,
} from "@/lib/plotlines/places";
import { updateStructure } from "@/lib/plotlines/structures";
import { failureMessage } from "@/lib/quests/api";
import { moveBy, moveItem } from "@/lib/storyboard";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import {
  DragHandle,
  reorderAnnouncements,
  reorderInstructions,
  RowMenu,
  SortableRow,
  useReorderSensors,
} from "./sortable";

interface BeatDraft {
  /** Identifies the row while it is edited; beats have no id of their own. */
  id: string;
  name: string;
  guidance: string;
  position: string;
  /** The saved position, which can hold more digits than the input shows. */
  storedPosition: number | null;
}

const beatDraft = (beat: PlotBeat, index: number): BeatDraft => ({
  id: `beat-${index + 1}`,
  name: beat.name,
  guidance: beat.guidance ?? "",
  position: percentInput(beat.targetPosition),
  storedPosition: beat.targetPosition,
});

/** Edits one of the world's own structures: its name, description, and beats. */
export function StructureEditor({
  projectSlug,
  structure,
  onSaved,
  onCancel,
}: {
  projectSlug: string;
  structure: PlotStructure;
  onSaved: (structure: PlotStructure) => void;
  onCancel: () => void;
}) {
  const [initial] = useState(() => ({
    name: structure.name,
    description: structure.description ?? "",
    beats: structure.beats.map(beatDraft),
  }));
  const [values, setValues] = useState(initial);
  const [added, setAdded] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sensors = useReorderSensors();
  const leave = useUnsavedChangesGuard(
    JSON.stringify(values) !== JSON.stringify(initial),
  );

  const { beats } = values;
  const setBeats = (next: BeatDraft[]) => setValues({ ...values, beats: next });
  const change = (id: string, fields: Partial<BeatDraft>) =>
    setBeats(beats.map((b) => (b.id === id ? { ...b, ...fields } : b)));
  const inOrder = (ids: string[]) =>
    setBeats(ids.map((id) => beats.find((b) => b.id === id)!));
  const ids = beats.map(({ id }) => id);
  const position = (beat: BeatDraft) =>
    positionFrom(beat.position, beat.storedPosition);

  const add = () => {
    setBeats([
      ...beats,
      {
        id: `added-${added + 1}`,
        name: "",
        guidance: "",
        position: "",
        storedPosition: null,
      },
    ]);
    setAdded(added + 1);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from !== -1 && to !== -1) setBeats(moveItem(beats, from, to));
  };

  const problem = !values.name.trim()
    ? "Enter a name for the structure."
    : !beats.length
      ? "A structure needs at least one plot point."
      : beats.some((beat) => !beat.name.trim())
        ? "Give every plot point a name."
        : beats.some((beat) => position(beat) === undefined)
          ? "A usual position is a percentage from 0 to 100."
          : null;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      onSaved(
        await updateStructure(projectSlug, structure.id, {
          name: values.name.trim(),
          description: values.description.trim() || null,
          beats: beats.map((beat) => ({
            name: beat.name.trim(),
            guidance: beat.guidance.trim() || null,
            targetPosition: position(beat) ?? null,
          })),
        }),
      );
    } catch (err) {
      setError(failureMessage(err, "save the structure"));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4" aria-label={structure.name}>
      <div className="max-w-md space-y-1.5">
        <Label htmlFor="structure-name">Name</Label>
        <Input
          id="structure-name"
          value={values.name}
          maxLength={PLOT_STRUCTURE_LIMITS.name}
          onChange={(e) => setValues({ ...values, name: e.target.value })}
          autoFocus
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="structure-description">Description</Label>
        <Textarea
          id="structure-description"
          value={values.description}
          maxLength={PLOT_STRUCTURE_LIMITS.description}
          onChange={(e) =>
            setValues({ ...values, description: e.target.value })
          }
          rows={2}
        />
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        accessibility={{
          announcements: reorderAnnouncements(
            (id) =>
              `plot point ${beats.find((b) => b.id === String(id))?.name ?? ""}`,
          ),
          screenReaderInstructions: reorderInstructions,
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol aria-label="Plot points" className="space-y-2">
            {beats.map((beat, index) => {
              const label = beat.name || `Plot point ${index + 1}`;
              const invalid = position(beat) === undefined;
              return (
                <SortableRow
                  key={beat.id}
                  id={beat.id}
                  className="rounded-xl border"
                >
                  {(handle) => (
                    <div className="flex items-start gap-2 p-3">
                      <DragHandle label={`Reorder ${label}`} handle={handle} />
                      <span className="mt-1.5 w-6 shrink-0 font-mono text-xs text-muted-foreground">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
                          <Input
                            aria-label={`Name of plot point ${index + 1}`}
                            value={beat.name}
                            maxLength={PLOT_STRUCTURE_LIMITS.beatName}
                            placeholder="Name"
                            onChange={(e) =>
                              change(beat.id, { name: e.target.value })
                            }
                          />
                          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                            around
                            <Input
                              aria-label={`Usual position of plot point ${index + 1}, in percent`}
                              aria-invalid={invalid || undefined}
                              inputMode="decimal"
                              value={beat.position}
                              onChange={(e) =>
                                change(beat.id, { position: e.target.value })
                              }
                            />
                            %
                          </div>
                        </div>
                        {invalid && (
                          <p className="text-sm text-destructive">
                            {INVALID_POSITION}
                          </p>
                        )}
                        <Textarea
                          aria-label={`Guidance for plot point ${index + 1}`}
                          value={beat.guidance}
                          maxLength={PLOT_STRUCTURE_LIMITS.guidance}
                          placeholder="What this plot point is for"
                          rows={2}
                          onChange={(e) =>
                            change(beat.id, { guidance: e.target.value })
                          }
                        />
                      </div>
                      <RowMenu
                        label={`Actions for ${label}`}
                        onMoveUp={
                          index > 0
                            ? () => inOrder(moveBy(ids, beat.id, -1))
                            : undefined
                        }
                        onMoveDown={
                          index < beats.length - 1
                            ? () => inOrder(moveBy(ids, beat.id, 1))
                            : undefined
                        }
                      >
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() =>
                            setBeats(beats.filter((b) => b.id !== beat.id))
                          }
                        >
                          <Trash2 />
                          Remove plot point
                        </DropdownMenuItem>
                      </RowMenu>
                    </div>
                  )}
                </SortableRow>
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={add}
        disabled={beats.length >= PLOT_STRUCTURE_LIMITS.beats}
      >
        <Plus />
        Add plot point
      </Button>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save structure"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => leave(onCancel)}
          disabled={saving}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
