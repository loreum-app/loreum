"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type {
  ItemTypeWithCount,
  Project,
  SharedWorld,
  WorldKind,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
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
import { api, ApiError } from "@/lib/api";
import {
  createRequest,
  draftFrom,
  type CreateRequest,
  type RecordDraft,
} from "@/lib/generators/record";
import { findSaved } from "@/lib/generators/saved-record";
import type { ResultPart } from "@/lib/generators/result";
import type { RecordTarget } from "@/lib/generators/types";
import { useQuestsAnswer } from "@/lib/quests/use-quests-available";
import { entityPath } from "@/lib/references";
import { newWorldPath } from "@/lib/return-to";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

interface WritableWorld {
  slug: string;
  name: string;
  kind: WorldKind;
}

/** Worlds the signed-in user can add records to, their own first. */
async function loadWritableWorlds(): Promise<WritableWorld[]> {
  const [own, shared] = await Promise.all([
    api<Project[]>("/projects"),
    api<SharedWorld[]>("/memberships").catch((error: unknown) => {
      // Collaboration is off on this server.
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    }),
  ]);
  return [
    ...own.filter((world) => !world.readOnlySince),
    ...shared.filter(
      (world) => world.role === "AUTHOR" && world.status === "ACTIVE",
    ),
  ].map(({ slug, name, kind }) => ({ slug, name, kind }));
}

const TARGET_LABELS: Record<RecordTarget, string> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ITEM: "Item",
  QUEST: "Quest",
  LORE: "Lore article",
};

/** What the "Save as" list holds: a kind of record, or a custom item type. */
type Choice = RecordTarget | `type:${string}`;
const targetOf = (choice: Choice): RecordTarget =>
  choice.startsWith("type:") ? "ITEM" : (choice as RecordTarget);

interface AddToWorldDialogProps {
  parts: readonly ResultPart[];
  targets: readonly RecordTarget[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Mounted once per result, since the draft starts from `parts`. */
export function AddToWorldDialog({
  parts,
  targets,
  open,
  onOpenChange,
}: AddToWorldDialogProps) {
  const [worlds, setWorlds] = useState<WritableWorld[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [world, setWorld] = useState<WritableWorld | null>(null);

  useEffect(() => {
    let current = true;
    loadWritableWorlds().then(
      (list) => {
        if (!current) return;
        setWorlds(list);
        setWorld(list[0] ?? null);
      },
      () => current && setLoadError(true),
    );
    return () => {
      current = false;
    };
  }, []);

  if (world && worlds) {
    return (
      <ReviewDialog
        parts={parts}
        targets={targets}
        open={open}
        onOpenChange={onOpenChange}
        worlds={worlds}
        world={world}
        onWorldChange={setWorld}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add to a world</DialogTitle>
          <DialogDescription>
            {loadError
              ? "Couldn't load your worlds. Close this and try again."
              : worlds
                ? "You have no world to add this to yet. Create one, then come back to this page's address to find the same result."
                : "Loading your worlds..."}
          </DialogDescription>
        </DialogHeader>
        {worlds && (
          <DialogFooter>
            <Link
              href={newWorldPath()}
              target="_blank"
              className={buttonVariants()}
            >
              Create a world in a new tab
            </Link>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ReviewDialog({
  parts,
  targets,
  open,
  onOpenChange,
  worlds,
  world,
  onWorldChange,
}: AddToWorldDialogProps & {
  worlds: readonly WritableWorld[];
  world: WritableWorld;
  onWorldChange: (world: WritableWorld) => void;
}) {
  const hasQuests = useQuestsAnswer(world.slug, world.kind);
  const itemTypes = useItemTypes(world.slug, targets.includes("ITEM"));
  // Until the world has answered, a quest isn't offered as something else.
  const asking = hasQuests === null && targets.includes("QUEST");
  const available = targets.filter(
    (target) => target !== "QUEST" || hasQuests !== false,
  );
  const [chosen, setChosen] = useState<Choice | null>(null);
  const options: { value: Choice; label: string }[] = available.flatMap(
    (target) => [
      { value: target, label: TARGET_LABELS[target] },
      ...(target === "ITEM"
        ? itemTypes.map((type) => ({
            value: `type:${type.id}` as const,
            label: type.name,
          }))
        : []),
    ],
  );
  // A choice the newly chosen world doesn't have falls back to its first.
  const choice =
    options.find(({ value }) => value === chosen)?.value ?? options[0]!.value;
  const target = targetOf(choice);

  // Each kind of record keeps its own edits, because an article's text holds
  // the secret lines that must not carry over into an entity's description.
  const [name, setName] = useState(parts[0]?.text ?? "");
  const [edits, setEdits] = useState<
    Partial<Record<RecordTarget, Partial<RecordDraft>>>
  >({});
  const draft: RecordDraft = {
    ...draftFrom(parts, target),
    ...edits[target],
    name,
  };
  const edit = (change: Partial<Omit<RecordDraft, "name">>) =>
    setEdits((prev) => ({ ...prev, [target]: { ...prev[target], ...change } }));
  const edited = name !== parts[0]?.text || Object.keys(edits).length > 0;

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedHref, setSavedHref] = useState<string | null>(null);
  // A request whose answer never came: it may have been carried out. The
  // form keeps what was sent until that is known.
  const [unanswered, setUnanswered] = useState<CreateRequest | null>(null);

  const guardedOpenChange = useDialogCloseGuard(
    open,
    edited && !savedHref,
    onOpenChange,
  );

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const itemType = itemTypes.find(({ id }) => choice === `type:${id}`);
    const request =
      unanswered ?? createRequest(world.slug, target, draft, itemType?.id);
    let sending = false;
    try {
      const found = unanswered && (await findSaved(unanswered));
      sending = true;
      const { slug } =
        found ??
        (await api<{ slug: string }>(request.path, {
          method: "POST",
          body: JSON.stringify(request.body),
        }));
      setSavedHref(
        target === "QUEST"
          ? `/projects/${world.slug}/quests/${slug}`
          : target === "LORE"
            ? `/projects/${world.slug}/lore/${slug}`
            : entityPath(world.slug, target, itemType?.slug ?? null, slug),
      );
    } catch (err) {
      if (sending && err instanceof ApiError && err.status < 500) {
        setUnanswered(null);
        setError(err.message);
      } else {
        setUnanswered(request);
        setError(
          "Loreum didn't answer, so it may have been added already. Press Add to check. It won't be added twice.",
        );
      }
    } finally {
      setSaving(false);
    }
  };

  if (savedHref) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Added to {world.name}</DialogTitle>
            <DialogDescription>{draft.name.trim()}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Keep generating
            </Button>
            <Link href={savedHref} className={buttonVariants()}>
              Open it
            </Link>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Add to a world</DialogTitle>
            <DialogDescription>
              Change anything you like. Nothing is saved until you press Add.
            </DialogDescription>
          </DialogHeader>

          <fieldset
            disabled={unanswered !== null}
            className="mt-4 min-w-0 space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Choices
                id="add-world"
                label="World"
                disabled={saving || unanswered !== null}
                value={world.slug}
                options={worlds.map(({ slug, name }) => ({
                  value: slug,
                  label: name,
                }))}
                onChange={(slug) =>
                  onWorldChange(worlds.find((one) => one.slug === slug)!)
                }
              />
              <Choices
                id="add-target"
                label="Save as"
                disabled={asking || saving || unanswered !== null}
                value={choice}
                options={options}
                onChange={(value) => setChosen(value as Choice)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="add-name">
                {target === "LORE" ? "Title" : "Name"}
              </Label>
              <Input
                id="add-name"
                value={draft.name}
                maxLength={100}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            {target !== "LORE" && (
              <TextField
                id="add-summary"
                label="Summary"
                rows={2}
                value={draft.summary}
                onChange={(summary) => edit({ summary })}
              />
            )}
            <TextField
              id="add-text"
              label={
                target === "QUEST"
                  ? "Notes, for authors only"
                  : target === "LORE"
                    ? "Text"
                    : "Description"
              }
              rows={8}
              required={target === "LORE"}
              value={draft.text}
              onChange={(text) => edit({ text })}
            />
            {target !== "LORE" && target !== "QUEST" && (
              <TextField
                id="add-secrets"
                label="Secrets, for authors only"
                rows={2}
                value={draft.secrets}
                onChange={(secrets) => edit({ secrets })}
              />
            )}
            {target !== "QUEST" && (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="add-secret"
                  checked={draft.secret}
                  onCheckedChange={(secret) => edit({ secret })}
                />
                <Label htmlFor="add-secret" className="font-normal">
                  Hide it from players and the public wiki
                </Label>
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </fieldset>

          <DialogFooter className="mt-6">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={asking || saving || !draft.name.trim()}
            >
              {saving ? "Adding..." : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A world's custom types an item can be saved as. A type with a required
 * field is left out, since a generated item has no value for it.
 */
function useItemTypes(worldSlug: string, wanted: boolean): ItemTypeWithCount[] {
  const [loaded, setLoaded] = useState<{
    worldSlug: string;
    types: ItemTypeWithCount[];
  } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    api<ItemTypeWithCount[]>(`/projects/${worldSlug}/entity-types`).then(
      (types) => current && setLoaded({ worldSlug, types }),
      // Without them the item can still be saved with no custom type.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [worldSlug, wanted]);
  if (loaded?.worldSlug !== worldSlug) return [];
  return loaded.types.filter(
    (type) => !(type.fieldSchema ?? []).some((field) => field.required),
  );
}

function Choices({
  id,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select
        items={options}
        value={value}
        disabled={disabled}
        onValueChange={(next) => next && onChange(next)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  ...field
}: {
  id: string;
  label: string;
  value: string;
  rows: number;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        {...field}
      />
    </div>
  );
}
