"use client";

import { useEffect, useId, useState } from "react";
import type {
  AddReadyMadeTypesRequest,
  AddReadyMadeTypesResponse,
  ReadyMadeType,
  ReadyMadeTypeOption,
  ReadyMadeTypesResponse,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Label } from "@loreum/ui/label";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { api } from "@/lib/api";
import { failureMessage, undoHistoryEntry } from "@/lib/quests/api";

const names = new Intl.ListFormat("en", { type: "conjunction" });

const characters = (count: number) =>
  count === 1 ? "1 character" : `${count} characters`;

/**
 * Adds Species, Cultures, and the other types Loreum has ready. They are
 * ordinary custom types once added.
 */
export function AddReadyMadeTypesDialog({
  open,
  onOpenChange,
  projectSlug,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** Called after types were added, and after that was undone. */
  onChanged: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        {open && (
          <AddTypes
            projectSlug={projectSlug}
            onChanged={onChanged}
            close={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddTypes({
  projectSlug,
  onChanged,
  close,
}: {
  projectSlug: string;
  onChanged: () => void;
  close: () => void;
}) {
  const path = `/projects/${projectSlug}/ready-made-types`;
  const [offer, setOffer] = useState<ReadyMadeTypesResponse | null>(null);
  const [picked, setPicked] = useState<ReadyMadeType[]>([]);
  const [linkSpecies, setLinkSpecies] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AddReadyMadeTypesResponse | null>(null);

  useEffect(() => {
    let stale = false;
    api<ReadyMadeTypesResponse>(path).then(
      (loaded) => !stale && setOffer(loaded),
      (err: unknown) =>
        !stale && setError(failureMessage(err, "load the ready-made types")),
    );
    return () => {
      stale = true;
    };
  }, [path]);

  const hasSpecies =
    picked.includes("species") ||
    offer?.types.some((type) => type.key === "species" && type.added) === true;
  const written = offer?.speciesAsText.characters ?? 0;
  const links = linkSpecies && hasSpecies && written > 0;
  const canAdd = !saving && (picked.length > 0 || links);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canAdd) return;
    const body: AddReadyMadeTypesRequest = {
      types: picked,
      linkSpecies: links,
    };
    setSaving(true);
    setError(null);
    try {
      setResult(
        await api<AddReadyMadeTypesResponse>(path, {
          method: "POST",
          body: JSON.stringify(body),
        }),
      );
      onChanged();
    } catch (err) {
      setError(failureMessage(err, "add the types"));
    } finally {
      setSaving(false);
    }
  };

  const undo = async (historyEntryId: string) => {
    setSaving(true);
    setError(null);
    try {
      await undoHistoryEntry(projectSlug, historyEntryId);
      onChanged();
      close();
    } catch (err) {
      setError(failureMessage(err, "undo it"));
      setSaving(false);
    }
  };

  const alert = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );

  if (result) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            {result.types.length > 0
              ? `Your world has ${names.format(result.types.map((type) => type.name))}`
              : "The species are linked"}
          </DialogTitle>
          <DialogDescription>
            {result.types.length > 0 &&
              "You can rename them and change their fields like any other type. "}
            {result.linkedCharacters > 0 &&
              `${characters(result.linkedCharacters)} now ${
                result.linkedCharacters === 1 ? "links" : "link"
              } to a species. `}
            {links &&
              result.remainingCharacters > 0 &&
              `${characters(result.remainingCharacters)} still ${
                result.remainingCharacters === 1 ? "has" : "have"
              } a species written as text.`}
          </DialogDescription>
        </DialogHeader>
        {alert}
        <DialogFooter className="mt-4">
          {result.historyEntryId !== null && (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void undo(result.historyEntryId!)}
            >
              Undo
            </Button>
          )}
          <Button onClick={close}>Done</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form onSubmit={add}>
      <DialogHeader>
        <DialogTitle>Add ready-made types</DialogTitle>
        <DialogDescription>
          Each one comes with its own fields. You can change everything about it
          afterwards.
        </DialogDescription>
      </DialogHeader>
      <div className="mt-4 space-y-4">
        {offer ? (
          <ul className="divide-y rounded-xl border">
            {offer.types.map((type) => (
              <TypeRow
                key={type.key}
                type={type}
                picked={picked.includes(type.key)}
                onPick={(on) =>
                  setPicked((current) =>
                    on
                      ? [...current, type.key]
                      : current.filter((key) => key !== type.key),
                  )
                }
              />
            ))}
          </ul>
        ) : (
          !error && <p className="text-sm text-muted-foreground">Loading...</p>
        )}
        {offer && hasSpecies && written > 0 && (
          <SpeciesChoice
            offer={offer.speciesAsText}
            checked={linkSpecies}
            onChange={setLinkSpecies}
          />
        )}
        {alert}
      </div>
      <DialogFooter className="mt-4">
        <Button type="submit" disabled={!canAdd}>
          {saving ? "Adding..." : "Add"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TypeRow({
  type,
  picked,
  onPick,
}: {
  type: ReadyMadeTypeOption;
  picked: boolean;
  onPick: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Checkbox
        id={id}
        className="mt-0.5"
        aria-describedby={`${id}-about`}
        checked={picked || type.added !== null}
        disabled={type.added !== null}
        onCheckedChange={onPick}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <Label htmlFor={id}>
          <EntityTypeIcon icon={type.icon} color={type.color} />
          {type.name}
        </Label>
        <div
          id={`${id}-about`}
          className="space-y-0.5 text-xs text-muted-foreground"
        >
          <p>{type.description}</p>
          <p>
            {type.added
              ? `Already in your world as "${type.added.name}".`
              : type.uses
                ? `Uses your own type "${type.uses.name}" and adds its links.`
                : `Fields: ${type.fields.join(", ")}.`}
          </p>
        </div>
      </div>
    </li>
  );
}

function SpeciesChoice({
  offer,
  checked,
  onChange,
}: {
  offer: ReadyMadeTypesResponse["speciesAsText"];
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        className="mt-0.5"
        aria-describedby={`${id}-about`}
        checked={checked}
        onCheckedChange={onChange}
      />
      <div className="space-y-0.5">
        <Label htmlFor={id}>
          Make species from what is written on {characters(offer.characters)}
        </Label>
        <p id={`${id}-about`} className="text-xs text-muted-foreground">
          Loreum creates a record for each species and links the characters to
          it: {names.format(offer.names)}.
        </p>
      </div>
    </div>
  );
}
