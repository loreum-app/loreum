"use client";

import { useId, useMemo, useState } from "react";
import type {
  ImportAction,
  ImportChoices,
  ImportRecord,
  ImportRecordChoice,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import {
  ACTION_LABELS,
  actionsFor,
  importKindLabel,
  placeLabel,
  withRecordChoices,
} from "@/lib/imports";
import { KindPicker } from "./kind-picker";
import { RecordDialog } from "./record-dialog";

const PAGE_SIZE = 50;

const FILTERS = {
  all: { label: "All", shows: () => true },
  clashes: {
    label: "Same name",
    shows: ({ clash }: ImportRecord) => clash !== null,
  },
  hidden: {
    label: "Hidden or with secrets",
    shows: ({ secret, secretTexts }: ImportRecord) => secret || secretTexts > 0,
  },
  skipped: {
    label: "Not imported",
    shows: ({ action }: ImportRecord) => action === "skip",
  },
} satisfies Record<
  string,
  { label: string; shows: (record: ImportRecord) => boolean }
>;
type Filter = keyof typeof FILTERS;

const BULK: { action: ImportAction; label: string }[] = [
  { action: "skip", label: "Don't import them" },
  { action: "update", label: "Update the existing records" },
  { action: "another", label: "Add them as new records" },
];

/** Every record of the import, in pages, with what happens to each. */
export function RecordReview({
  importId,
  records,
  choices,
  types,
  disabled,
  onChoose,
}: {
  importId: string;
  records: readonly ImportRecord[];
  choices: ImportChoices;
  types: readonly string[];
  disabled: boolean;
  onChoose: (choices: ImportChoices) => void;
}) {
  const id = useId();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [openKey, setOpenKey] = useState<string | null>(null);

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return records.filter(
      (record) =>
        FILTERS[filter].shows(record) &&
        (!words || record.name.toLowerCase().includes(words)),
    );
  }, [records, filter, query]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  // A choice can take records out of the filter, and the last page with them.
  const at = Math.min(page, pages - 1);

  const inWorld = records.filter(
    ({ clash, saved }) => clash === "world" && !saved,
  );
  const change = (keys: readonly string[], next: ImportRecordChoice) =>
    onChoose(withRecordChoices(choices, keys, next));
  const open = records.find(({ key }) => key === openKey) ?? null;

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-8">
      <h2 id={`${id}-heading`} className="text-lg">
        Records
      </h2>
      {inWorld.length > 0 && (
        <div className="mt-3 rounded-lg border p-4">
          <p className="text-sm">
            {inWorld.length === 1
              ? "1 record has the same name as a record in your world."
              : `${inWorld.length.toLocaleString("en")} records have the same names as records in your world.`}{" "}
            <span className="text-muted-foreground">
              An update replaces the texts and fields that your file has, adds
              its tags and other names, and keeps everything else.
            </span>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {BULK.map(({ action, label }) => (
              <Button
                key={action}
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() =>
                  change(
                    inWorld.map(({ key }) => key),
                    { action },
                  )
                }
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Input
          type="search"
          aria-label="Search the records"
          placeholder="Search..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
          className="w-56"
        />
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {(Object.keys(FILTERS) as Filter[]).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={filter === key ? "secondary" : "ghost"}
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key);
                setPage(0);
              }}
            >
              {FILTERS[key].label}{" "}
              {records.filter(FILTERS[key].shows).length.toLocaleString("en")}
            </Button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No records to show here.
        </p>
      ) : (
        <ul className="mt-4 divide-y rounded-lg border">
          {shown.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE).map((record) => {
            const kind =
              (!record.saved && choices.records?.[record.key]?.kind) ||
              record.kind;
            return (
              <li
                key={record.key}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 md:grid md:grid-cols-[minmax(0,1fr)_11rem_auto_13rem]"
              >
                <div className="relative w-full min-w-0">
                  <button
                    type="button"
                    onClick={() => setOpenKey(record.key)}
                    className="max-w-full text-left text-sm font-medium break-words underline decoration-border underline-offset-4 after:absolute after:inset-0 hover:decoration-foreground"
                  >
                    {record.name}
                  </button>
                  <p className="text-xs break-words text-muted-foreground">
                    {[
                      placeLabel(record.place),
                      record.secretTexts > 0 &&
                        `${record.secretTexts} secret ${record.secretTexts === 1 ? "text" : "texts"}`,
                      record.clash === "files" &&
                        "another record in your files has this name",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <KindPicker
                  aria-label={`Type of ${record.name}: ${importKindLabel(kind)}`}
                  value={kind}
                  types={types}
                  disabled={disabled || record.saved}
                  onChange={(next) => change([record.key], { kind: next })}
                  className="w-44"
                />
                <Label className="text-xs font-normal">
                  <Checkbox
                    checked={record.secret}
                    disabled={
                      disabled || record.saved || choices.allSecret === true
                    }
                    onCheckedChange={(checked) =>
                      change([record.key], { secret: checked === true })
                    }
                  />
                  <span>
                    Hidden<span className="sr-only">: {record.name}</span>
                  </span>
                </Label>
                {record.saved ? (
                  <span className="w-52 text-xs text-muted-foreground">
                    Already imported
                  </span>
                ) : (
                  <Select
                    value={record.action}
                    disabled={disabled}
                    onValueChange={(next) => {
                      const action = actionsFor(record.clash).find(
                        (one) => one === next,
                      );
                      if (action) change([record.key], { action });
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={`What to do with ${record.name}`}
                      className="w-52"
                    >
                      <SelectValue>{ACTION_LABELS[record.action]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {actionsFor(record.clash).map((action) => (
                        <SelectItem key={action} value={action}>
                          {ACTION_LABELS[action]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
          <Button
            size="sm"
            variant="outline"
            disabled={at === 0}
            onClick={() => setPage(at - 1)}
          >
            Previous
          </Button>
          Page {at + 1} of {pages}
          <Button
            size="sm"
            variant="outline"
            disabled={at === pages - 1}
            onClick={() => setPage(at + 1)}
          >
            Next
          </Button>
        </div>
      )}

      <RecordDialog
        importId={importId}
        record={open}
        types={types}
        disabled={disabled}
        onChange={(next) => change([open!.key], next)}
        onClose={() => setOpenKey(null)}
      />
    </section>
  );
}
