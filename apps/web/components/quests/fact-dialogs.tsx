"use client";

import { useState } from "react";
import { FACT_LIMITS, factValueProblem } from "@loreum/references";
import type { StoryFact, StoryFactType, StoryFactValue } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Textarea } from "@loreum/ui/textarea";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  createStoryFact,
  deleteStoryFact,
  failureMessage,
  mergeStoryFact,
  updateStoryFact,
} from "@/lib/quests/api";
import { counted } from "@/lib/quests/list";
import { FACT_TYPE_LABELS, FACT_TYPES } from "@/lib/quests/story-facts";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

/** The longest description the API accepts. */
const DESCRIPTION_MAX = 2000;

interface FactForm {
  name: string;
  type: StoryFactType;
  /** As typed, or "yes" and "no". */
  start: string;
  description: string;
}

const emptyStart = (type: StoryFactType) =>
  type === "BOOLEAN" ? "no" : type === "NUMBER" ? "0" : "";

const startText = ({ type, startValue }: StoryFact) =>
  type === "BOOLEAN" ? (startValue ? "yes" : "no") : String(startValue);

function startValueOf({ type, start }: FactForm): StoryFactValue {
  if (type === "BOOLEAN") return start === "yes";
  // An empty field isn't 0, so it is refused.
  if (type === "NUMBER") return start.trim() === "" ? NaN : Number(start);
  return start.trim();
}

/** Creates a fact, or edits one. A fact keeps its type once it exists. */
export function FactDialog({
  projectSlug,
  fact,
  onClose,
  onSaved,
}: {
  projectSlug: string;
  /** Null for a new fact. */
  fact: StoryFact | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [initial] = useState<FactForm>(() =>
    fact
      ? {
          name: fact.name,
          type: fact.type,
          start: startText(fact),
          description: fact.description ?? "",
        }
      : { name: "", type: "BOOLEAN", start: "no", description: "" },
  );
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (fields: Partial<FactForm>) =>
    setForm((current) => ({ ...current, ...fields }));
  const guardedOpenChange = useDialogCloseGuard(
    true,
    JSON.stringify(form) !== JSON.stringify(initial),
    (open) => !open && onClose(),
    () => setForm(initial),
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !form.name.trim()) return;
    const startValue = startValueOf(form);
    const problem = factValueProblem(form.type, startValue);
    if (problem) {
      setError(`The starting value ${problem}.`);
      return;
    }
    const fields = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      startValue,
    };
    setSaving(true);
    setError(null);
    try {
      if (fact) await updateStoryFact(projectSlug, fact.id, fields);
      else await createStoryFact(projectSlug, { ...fields, type: form.type });
      onSaved();
    } catch (failure) {
      setError(failureMessage(failure, "save the fact"));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={guardedOpenChange}>
      <DialogContent>
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {fact ? "Edit story fact" : "New story fact"}
            </DialogTitle>
            <DialogDescription>
              {fact
                ? "A new name shows everywhere the fact is used."
                : "Something the story remembers, such as whether the player met someone or how much a companion trusts them."}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="fact-name">Name</Label>
              <Input
                id="fact-name"
                value={form.name}
                onChange={(event) => change({ name: event.target.value })}
                placeholder="The player has the vault key"
                maxLength={FACT_LIMITS.name}
                autoFocus
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              {!fact && (
                <div className="space-y-2">
                  <Label htmlFor="fact-type">Type</Label>
                  <Select
                    value={form.type}
                    items={FACT_TYPE_LABELS}
                    onValueChange={(type) =>
                      type && change({ type, start: emptyStart(type) })
                    }
                  >
                    <SelectTrigger id="fact-type" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FACT_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {FACT_TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="fact-start">When the story starts</Label>
                {form.type === "BOOLEAN" ? (
                  <Select
                    value={form.start}
                    items={{ no: "No", yes: "Yes" }}
                    onValueChange={(start) => start && change({ start })}
                  >
                    <SelectTrigger id="fact-start" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="no">No</SelectItem>
                      <SelectItem value="yes">Yes</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id="fact-start"
                    value={form.start}
                    inputMode={form.type === "NUMBER" ? "decimal" : undefined}
                    maxLength={FACT_LIMITS.text}
                    placeholder={form.type === "TEXT" ? "Nothing yet" : "0"}
                    onChange={(event) => change({ start: event.target.value })}
                  />
                )}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="fact-description">Description</Label>
              <Textarea
                id="fact-description"
                value={form.description}
                rows={3}
                maxLength={DESCRIPTION_MAX}
                onChange={(event) =>
                  change({ description: event.target.value })
                }
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={saving || !form.name.trim()}>
              {saving ? "Saving..." : fact ? "Save" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Moves every use of a fact to another one that means the same. */
export function MergeFactDialog({
  projectSlug,
  fact,
  facts,
  onClose,
  onMerged,
}: {
  projectSlug: string;
  fact: StoryFact;
  facts: readonly StoryFact[];
  onClose: () => void;
  onMerged: () => void;
}) {
  const [keptId, setKeptId] = useState("");
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = facts.filter(
    (other) => other.id !== fact.id && other.type === fact.type,
  );
  const kept = others.find((other) => other.id === keptId);

  const merge = async () => {
    if (!kept || merging) return;
    setMerging(true);
    setError(null);
    try {
      await mergeStoryFact(projectSlug, fact.id, kept.id);
      onMerged();
    } catch (failure) {
      setError(failureMessage(failure, "merge the facts"));
      setMerging(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !merging && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Merge “{fact.name}”</DialogTitle>
          <DialogDescription>
            Choose the fact to keep. Every condition and change that uses “
            {fact.name}” will use that one, and “{fact.name}” is deleted.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="kept-fact">Keep</Label>
          <Combobox
            id="kept-fact"
            options={others.map(({ id, name }) => ({ value: id, label: name }))}
            value={keptId}
            onValueChange={setKeptId}
            placeholder="Choose a fact"
            searchPlaceholder="Search facts..."
            emptyMessage={
              others.length > 0
                ? "No facts match."
                : `No other fact has the type ${FACT_TYPE_LABELS[fact.type].toLowerCase()}.`
            }
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={merging}>
            Cancel
          </Button>
          <Button onClick={() => void merge()} disabled={!kept || merging}>
            {merging ? "Merging..." : "Merge"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Deletes a fact that nothing uses, or says where it is used. */
export function DeleteFactDialog({
  projectSlug,
  fact,
  places,
  onClose,
  onDeleted,
}: {
  projectSlug: string;
  fact: StoryFact;
  /** Links to where the fact is used. */
  places: React.ReactNode;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const uses = fact.checkedBy.length + fact.changedBy.length;
  return (
    <ConfirmDeleteDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={uses > 0 ? `“${fact.name}” is in use` : `Delete “${fact.name}”?`}
      description={
        uses > 0
          ? `Remove it from ${counted(uses, "condition or change", "conditions and changes")} first, or merge it into another fact.`
          : "No quest or conversation uses it. You can undo this from the world's history."
      }
      confirmDisabled={uses > 0}
      onConfirm={async () => {
        await deleteStoryFact(projectSlug, fact.id);
        onDeleted();
      }}
    >
      {uses > 0 && <div className="max-h-60 overflow-y-auto">{places}</div>}
    </ConfirmDeleteDialog>
  );
}
