"use client";

import { useEffect, useId, useState } from "react";
import {
  IMPORT_LIMITS,
  type ImportRecord,
  type ImportRecordChoice,
  type ImportRecordPreview,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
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
import { api } from "@/lib/api";
import { placeLabel } from "@/lib/imports";
import { Markdown } from "@/components/markdown";
import { KindPicker } from "./kind-picker";

/** One record as it will be saved, with its name and kind to change. */
export function RecordDialog({
  record,
  onClose,
  ...rest
}: {
  importId: string;
  /** Null closes the dialog. */
  record: ImportRecord | null;
  types: readonly string[];
  disabled: boolean;
  onChange: (change: ImportRecordChoice) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={record !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        {record && (
          <RecordDetails
            key={record.key}
            record={record}
            onClose={onClose}
            {...rest}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RecordDetails({
  importId,
  record,
  types,
  disabled,
  onChange,
  onClose,
}: {
  importId: string;
  record: ImportRecord;
  types: readonly string[];
  disabled: boolean;
  onChange: (change: ImportRecordChoice) => void;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(record.name);
  const [kind, setKind] = useState(record.kind);
  const [preview, setPreview] = useState<ImportRecordPreview | null>(null);
  const [failed, setFailed] = useState(false);
  const locked = disabled || record.saved;

  useEffect(() => {
    let stale = false;
    api<ImportRecordPreview>(
      `/me/imports/${importId}/records/${encodeURIComponent(record.key)}`,
    )
      .then((next) => {
        if (stale) return;
        setPreview(next);
        setFailed(false);
      })
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [importId, record.key]);

  const apply = () => {
    const next = name.trim();
    const change: ImportRecordChoice = {
      ...(next !== record.name && { name: next }),
      ...(kind !== record.kind && { kind }),
    };
    if (Object.keys(change).length) onChange(change);
    onClose();
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <DialogHeader>
        <DialogTitle>{record.name}</DialogTitle>
        <DialogDescription>From {placeLabel(record.place)}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={IMPORT_LIMITS.nameLength}
            disabled={locked}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-kind`}>Kind</Label>
          <KindPicker
            id={`${id}-kind`}
            value={kind}
            types={types}
            disabled={locked}
            onChange={setKind}
            className="w-full"
          />
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t load what this record holds.
        </p>
      )}
      {preview && <Contents preview={preview} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={locked || !name.trim()}>
          Done
        </Button>
      </DialogFooter>
    </form>
  );
}

function Contents({ preview }: { preview: ImportRecordPreview }) {
  const texts = [
    ["Summary", preview.summary],
    ["Text", preview.text],
    ["Backstory", preview.backstory],
    ["Notes", preview.notes],
  ].filter(([, text]) => text) as [string, string][];
  return (
    <div className="space-y-4">
      {(preview.otherNames.length > 0 ||
        preview.tags.length > 0 ||
        preview.fields.length > 0) && (
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
          {preview.otherNames.length > 0 && (
            <Fact label="Other names" value={preview.otherNames.join(", ")} />
          )}
          {preview.tags.length > 0 && (
            <Fact label="Tags" value={preview.tags.join(", ")} />
          )}
          {preview.fields.map(({ label, value }, index) => (
            <Fact key={index} label={label} value={value} />
          ))}
        </dl>
      )}
      {texts.map(([label, text]) => (
        <section key={label}>
          <h3 className="eyebrow text-muted-foreground">{label}</h3>
          <Markdown className="mt-1">{withPlainLinks(text)}</Markdown>
        </section>
      ))}
      {preview.secrets.map((text, index) => (
        <section key={index} className="rounded-lg border border-dashed p-3">
          <h3 className="eyebrow text-muted-foreground">Secret</h3>
          <Markdown className="mt-1">{withPlainLinks(text)}</Markdown>
        </section>
      ))}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </>
  );
}

/** Links in bold: the records that they lead to aren't in the world yet. */
const withPlainLinks = (text: string) =>
  text.replace(
    /\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g,
    (_link, target: string, label?: string) => `**${label ?? target}**`,
  );
