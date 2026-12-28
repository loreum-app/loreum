"use client";

import { useEffect, useId, useState } from "react";
import { MAX_LINKED_SPECIES } from "@loreum/types";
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
import { undoHistoryEntry } from "@/lib/history";
import { failureMessage } from "@/lib/quests/api";
import { undoFailureText } from "@/lib/undo-failure";

const names = new Intl.ListFormat("en", { type: "conjunction" });

const characters = (count: number) =>
  count === 1 ? "1 character" : `${count} characters`;

const skippedText = (count: number) =>
  `${characters(count)} ${count === 1 ? "keeps its" : "keep their"} species as text, because it can't become a record. Usually the text is longer than 100 characters or contains [[ ]] or |, or the character's kind has no species field.`;

/** What the requests of this dialog have done, added up. */
interface Outcome {
  types: AddReadyMadeTypesResponse["types"];
  linked: number;
  remaining: number;
  skipped: number;
  /** The history entry of each request, oldest first. */
  entryIds: string[];
}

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
  const [outcome, setOutcome] = useState<Outcome | null>(null);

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
  const skipped = offer?.speciesAsText.skipped ?? 0;
  const links = linkSpecies && hasSpecies && written > 0;
  const canAdd = !saving && (picked.length > 0 || links);

  const send = async (body: AddReadyMadeTypesRequest, action: string) => {
    setSaving(true);
    setError(null);
    try {
      const result = await api<AddReadyMadeTypesResponse>(path, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setOutcome((before) => ({
        types: before?.types ?? result.types,
        linked: (before?.linked ?? 0) + result.linkedCharacters,
        remaining: result.remainingCharacters,
        skipped: result.skippedCharacters,
        entryIds: [
          ...(before?.entryIds ?? []),
          ...(result.historyEntryId === null ? [] : [result.historyEntryId]),
        ],
      }));
      onChanged();
    } catch (err) {
      setError(failureMessage(err, action));
    } finally {
      setSaving(false);
    }
  };

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (canAdd) {
      void send({ types: picked, linkSpecies: links }, "add the types");
    }
  };

  // Newest first: an earlier request can have made species that a later one
  // linked more characters to. What is undone is taken off the list, so a
  // retry goes on from there.
  const undo = async (entryIds: readonly string[]) => {
    setSaving(true);
    setError(null);
    try {
      for (const id of [...entryIds].reverse()) {
        await undoHistoryEntry(projectSlug, id);
        setOutcome(
          (current) =>
            current && {
              ...current,
              entryIds: current.entryIds.filter((entryId) => entryId !== id),
            },
        );
      }
      onChanged();
      close();
    } catch (err) {
      setError(undoFailureText(err, "Couldn't undo it. "));
      onChanged();
      setSaving(false);
    }
  };

  const alert = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );

  if (outcome) {
    const { types, linked, remaining, entryIds } = outcome;
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            {types.length > 0
              ? `Your world has ${names.format(types.map((type) => type.name))}`
              : "The species are linked"}
          </DialogTitle>
          <DialogDescription>
            {types.length > 0 &&
              "You can rename them and change their fields like any other type. "}
            {linked > 0 &&
              `${characters(linked)} now ${
                linked === 1 ? "links" : "link"
              } to a species. `}
            {links &&
              remaining > 0 &&
              `${characters(remaining)} still ${
                remaining === 1 ? "has" : "have"
              } a species written as text. `}
            {links && outcome.skipped > 0 && skippedText(outcome.skipped)}
          </DialogDescription>
        </DialogHeader>
        {alert}
        <DialogFooter className="mt-4">
          {entryIds.length > 0 && (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void undo(entryIds)}
            >
              Undo
            </Button>
          )}
          {links && remaining > 0 && (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() =>
                void send({ types: [], linkSpecies: true }, "link the species")
              }
            >
              Link the next {Math.min(remaining, MAX_LINKED_SPECIES)}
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
        {offer && hasSpecies && written === 0 && skipped > 0 && (
          <p className="text-xs text-muted-foreground">
            {skippedText(skipped)}
          </p>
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
          {offer.skipped > 0 && ` ${skippedText(offer.skipped)}`}
        </p>
      </div>
    </div>
  );
}
