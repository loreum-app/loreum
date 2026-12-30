"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type {
  ImportKind,
  ImportReview,
  ItemTypeWithCount,
  WorldImport,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Label } from "@loreum/ui/label";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/images";
import { importKindLabel, type useImport } from "@/lib/imports";
import { ColumnMatching } from "./column-matching";
import { KindPicker } from "./kind-picker";
import { RecordReview } from "./record-review";
import { WarningList } from "./warning-list";

const NO_TYPES: string[] = [];

/** What saving the import would do, and everything the author can change. */
export function ImportReviewForm({
  data,
  review,
  work,
}: {
  data: WorldImport;
  review: ImportReview;
  work: ReturnType<typeof useImport>;
}) {
  const id = useId();
  const { choices, choosing, choose } = work;
  const [saving, setSaving] = useState(false);
  const worldTypes = useWorldTypes(data.world?.slug ?? null);
  const types = useMemo(
    () => [...new Set([...worldTypes, ...review.newTypes])],
    [worldTypes, review.newTypes],
  );

  const groups = useMemo(() => groupsOf(review), [review]);
  const partSaved = review.records.some(({ saved }) => saved);
  const toSave = review.counts.reduce(
    (total, { create, update }) => total + create + update,
    0,
  );
  const world = data.world?.name ?? data.newWorldName;
  const refusal = work.saveError ?? review.refusal;
  const picturesOn = choices.pictures !== false;
  const allSecret = choices.allSecret === true;
  const willBeSaved = review.records.filter(
    ({ action, saved }) => action !== "skip" && !saved,
  );
  const hidden = willBeSaved.filter(({ secret }) => secret).length;
  const secretTexts = willBeSaved.reduce(
    (total, record) => total + record.secretTexts,
    0,
  );

  const save = async () => {
    setSaving(true);
    await work.save();
    setSaving(false);
  };

  return (
    <>
      <section aria-labelledby={`${id}-sum`} className="mt-8">
        <h2 id={`${id}-sum`} className="text-lg">
          What will be imported
        </h2>
        {review.counts.length > 0 ? (
          <table className="mt-3 w-full max-w-md text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 font-medium">Type</th>
                <th className="py-1 text-right font-medium">New</th>
                <th className="py-1 text-right font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y border-y">
              {review.counts.map(({ kind, create, update }) => (
                <tr key={kind}>
                  <th className="py-1.5 font-normal">
                    {importKindLabel(kind, 2)}
                    {kind.startsWith("TYPE:") &&
                      review.newTypes.includes(kind.slice(5)) && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          a new type
                        </span>
                      )}
                  </th>
                  <td className="py-1.5 text-right">
                    {create.toLocaleString("en")}
                  </td>
                  <td className="py-1.5 text-right">
                    {update.toLocaleString("en")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            No records will be imported.
          </p>
        )}
        <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
          {review.skipped > 0 && (
            <li>
              {review.skipped.toLocaleString("en")}{" "}
              {review.skipped === 1 ? "record" : "records"} won&apos;t be
              imported
            </li>
          )}
          {(hidden > 0 || secretTexts > 0) && (
            <li>
              {[
                hidden > 0 &&
                  `${hidden.toLocaleString("en")} hidden ${hidden === 1 ? "record" : "records"}`,
                secretTexts > 0 &&
                  `${secretTexts.toLocaleString("en")} secret ${secretTexts === 1 ? "text" : "texts"}`,
              ]
                .filter(Boolean)
                .join(" and ")}
              {hidden + secretTexts === 1
                ? ". Only you and your co-authors see it until you share it."
                : ". Only you and your co-authors see them until you share them."}
            </li>
          )}
        </ul>
        <div className="mt-4">
          <Label className="font-normal">
            <Checkbox
              checked={allSecret}
              disabled={choosing || saving}
              aria-describedby={`${id}-all-secret`}
              onCheckedChange={(checked) =>
                void choose({ ...choices, allSecret: checked === true })
              }
            />
            Import everything hidden
          </Label>
          <p
            id={`${id}-all-secret`}
            className="mt-1 text-sm text-muted-foreground"
          >
            Only you and your co-authors will see the imported records until you
            share them. This includes records in your world that the import
            updates.
          </p>
        </div>
        {(review.pictures.count > 0 || !picturesOn) && (
          <div className="mt-4">
            <Label className="font-normal">
              <Checkbox
                checked={picturesOn}
                disabled={choosing || saving}
                onCheckedChange={(checked) =>
                  void choose({ ...choices, pictures: checked === true })
                }
              />
              {picturesOn
                ? `Import the pictures (${review.pictures.count.toLocaleString("en")}, ${formatBytes(review.pictures.bytes)})`
                : "Import the pictures"}
            </Label>
            {!review.pictures.fit && (
              <p role="alert" className="mt-1 text-sm text-destructive">
                The world&apos;s owner doesn&apos;t have enough image storage
                for these pictures. Import without them, or free up space first.
              </p>
            )}
          </div>
        )}
        <WarningList
          title="Things to check"
          warnings={review.warnings}
          more={review.moreWarnings}
        />
        <HistoryNotice history={review.history} />
      </section>

      {data.tables.length > 0 && !partSaved && (
        <ColumnMatching
          tables={data.tables}
          types={types}
          disabled={choosing || saving}
          onApply={(changed) =>
            void choose({
              ...choices,
              tables: Object.fromEntries(
                data.tables.map(({ id }) => [
                  id,
                  {
                    ...choices.tables?.[id],
                    ...changed[id],
                    columns: {
                      ...choices.tables?.[id]?.columns,
                      ...changed[id]?.columns,
                    },
                  },
                ]),
              ),
            })
          }
        />
      )}
      {data.tables.length === 0 && groups.length > 0 && (
        <section aria-labelledby={`${id}-groups`} className="mt-8">
          <h2 id={`${id}-groups`} className="text-lg">
            {data.source === "WORLD_ANVIL" ? "Templates" : "Folders"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Loreum guessed what each{" "}
            {data.source === "WORLD_ANVIL" ? "template" : "folder"} holds, and
            you can change them here. Change individual imports in the Records
            section below.
          </p>
          <ul className="mt-3 divide-y rounded-lg border">
            {groups.map(({ group, kind, count }, index) => (
              <li
                key={group}
                className="flex flex-wrap items-center gap-3 px-4 py-2"
              >
                <Label
                  htmlFor={`${id}-group-${index}`}
                  className="min-w-0 flex-1 font-normal break-words"
                >
                  {group || "Notes outside any folder"}
                  <span className="text-muted-foreground">
                    {count.toLocaleString("en")}
                  </span>
                </Label>
                <KindPicker
                  id={`${id}-group-${index}`}
                  value={choices.groups?.[group]?.kind ?? kind}
                  types={types}
                  disabled={saving}
                  onChange={(next) =>
                    void choose({
                      ...choices,
                      groups: { ...choices.groups, [group]: { kind: next } },
                    })
                  }
                  className="w-48"
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      <RecordReview
        importId={data.id}
        records={review.records}
        choices={choices}
        types={types}
        disabled={saving}
        onChoose={(next) => void choose(next)}
      />

      <div className="sticky bottom-0 mt-8 flex flex-wrap items-center gap-3 border-t bg-background py-4">
        <Button
          onClick={() => void save()}
          disabled={
            saving ||
            choosing ||
            toSave === 0 ||
            !review.pictures.fit ||
            review.refusal !== null
          }
        >
          {saving
            ? "Starting..."
            : `Import ${toSave.toLocaleString("en")} ${toSave === 1 ? "record" : "records"}`}
        </Button>
        <p className="text-sm text-muted-foreground">
          {partSaved
            ? `Press Import to add the remaining records to ${world}.`
            : `Nothing is added to ${world} until you press Import.`}
        </p>
        {review.audience !== "members" && review.open > 0 && (
          <p className="w-full text-sm font-medium">
            {`${review.open.toLocaleString("en")} of these records can be read by ${review.audience === "public" ? "everyone, because the world is public" : "everyone who has the world's link"}.`}
          </p>
        )}
        {refusal && (
          <p role="alert" className="w-full text-sm text-destructive">
            {refusal}
          </p>
        )}
      </div>
    </>
  );
}

/** What the plan's limit on the history means for this import, if anything. */
function HistoryNotice({ history }: Pick<ImportReview, "history">) {
  if (!history.losesEarlier && history.canUndoAll) return null;
  const limit = history.limit.toLocaleString("en");
  return (
    <div className="mt-4 rounded-lg border border-warning/30 bg-warning/5 p-4 text-sm">
      <p className="font-medium">
        This import adds about {history.entries.toLocaleString("en")} changes to
        the world&apos;s history
      </p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {history.losesEarlier && (
          <li>
            Importing removes the oldest changes from the history. You
            won&apos;t be able to undo those changes, but your records stay as
            they are.
          </li>
        )}
        {!history.canUndoAll && (
          <li>
            You won&apos;t be able to undo all of this import. The history keeps
            the last {limit} changes on this world&apos;s plan, and each undo
            counts as a change too.
          </li>
        )}
      </ul>
    </div>
  );
}

/** The groups in the order of the files, with the kind most of each has. */
function groupsOf({ records }: ImportReview) {
  const groups = new Map<string, Map<ImportKind, number>>();
  for (const { group, kind } of records) {
    const kinds = groups.get(group) ?? new Map<ImportKind, number>();
    groups.set(group, kinds.set(kind, (kinds.get(kind) ?? 0) + 1));
  }
  return [...groups].map(([group, kinds]) => {
    const byCount = [...kinds].sort((a, b) => b[1] - a[1]);
    return {
      group,
      kind: byCount[0]![0],
      count: byCount.reduce((total, [, count]) => total + count, 0),
    };
  });
}

/** The names of the custom types that a world has. */
function useWorldTypes(slug: string | null): string[] {
  const [names, setNames] = useState(NO_TYPES);
  useEffect(() => {
    if (slug === null) return;
    api<ItemTypeWithCount[]>(`/projects/${slug}/entity-types`)
      .then((types) => setNames(types.map(({ name }) => name)))
      // The types can still be named by typing.
      .catch(() => {});
  }, [slug]);
  return names;
}
