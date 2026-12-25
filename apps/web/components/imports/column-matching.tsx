"use client";

import { useId, useState } from "react";
import {
  IMPORT_COLUMN_USES,
  type ImportChoices,
  type ImportTable,
  type ImportTableChoice,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { COLUMN_USE_LABELS } from "@/lib/imports";
import { KindPicker } from "./kind-picker";

type Tables = NonNullable<ImportChoices["tables"]>;

/**
 * What each sheet of a spreadsheet holds, and what each column fills. Loreum
 * reads the files again after a change, so changes are sent together.
 */
export function ColumnMatching({
  tables,
  types,
  disabled,
  onApply,
}: {
  tables: readonly ImportTable[];
  types: readonly string[];
  disabled: boolean;
  onApply: (tables: Tables) => void;
}) {
  const id = useId();
  const [changed, setChanged] = useState<Tables>({});
  const change = (tableId: string, next: ImportTableChoice) =>
    setChanged((current) => ({
      ...current,
      [tableId]: {
        ...current[tableId],
        ...next,
        columns: { ...current[tableId]?.columns, ...next.columns },
      },
    }));

  return (
    <section aria-labelledby={`${id}-heading`} className="mt-8">
      <h2 id={`${id}-heading`} className="text-lg">
        Columns
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Loreum matched the columns by their headings. Change what isn&apos;t
        right. Two columns that go into Name, such as a first and a last name,
        make one name. Players and readers of a public wiki can see Notes; only
        you and your co-authors see Secrets.
      </p>
      {tables.map((table, index) => {
        const kind = changed[table.id]?.kind ?? table.kind;
        const chosenUse = (column: number) =>
          changed[table.id]?.columns?.[column] ??
          table.columns.find((one) => one.index === column)!.use;
        const names = table.columns.filter(
          (c) => chosenUse(c.index) === "name",
        );
        const label = table.sheet
          ? `${table.sheet} (${table.file})`
          : table.file;
        return (
          <div key={table.id} className="mt-4 rounded-lg border">
            <div className="flex flex-wrap items-center gap-3 border-b p-4">
              <p className="min-w-full flex-1 text-sm font-medium break-words sm:min-w-0">
                {label}{" "}
                <span className="font-normal text-muted-foreground">
                  {table.rowCount.toLocaleString("en")}{" "}
                  {table.rowCount === 1 ? "row" : "rows"}
                </span>
              </p>
              <Label htmlFor={`${id}-kind-${index}`}>Each row is a</Label>
              <KindPicker
                id={`${id}-kind-${index}`}
                value={kind}
                types={types}
                onChange={(next) => change(table.id, { kind: next })}
                disabled={disabled}
                className="w-48"
              />
            </div>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Columns of {label}</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Heading</th>
                  <th className="hidden px-4 py-2 font-medium sm:table-cell">
                    First values
                  </th>
                  <th className="px-4 py-2 font-medium">Goes into</th>
                </tr>
              </thead>
              <tbody className="divide-y border-t">
                {table.columns.map((column) => (
                  <tr key={column.index}>
                    <th className="px-4 py-2 font-normal break-words">
                      {column.heading || `Column ${column.index + 1}`}
                    </th>
                    <td className="hidden max-w-64 truncate px-4 py-2 text-muted-foreground sm:table-cell">
                      {column.samples.join(", ")}
                    </td>
                    <td className="px-4 py-2">
                      <Select
                        value={chosenUse(column.index)}
                        disabled={disabled}
                        onValueChange={(next) => {
                          const use = IMPORT_COLUMN_USES.find(
                            (one) => one === next,
                          );
                          if (!use) return;
                          change(table.id, {
                            columns: { [column.index]: use },
                          });
                        }}
                      >
                        <SelectTrigger
                          aria-label={`${column.heading || `Column ${column.index + 1}`} goes into`}
                          className="w-48"
                        >
                          <SelectValue>
                            {COLUMN_USE_LABELS[chosenUse(column.index)]}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {IMPORT_COLUMN_USES.map((use) => (
                            <SelectItem key={use} value={use}>
                              {COLUMN_USE_LABELS[use]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {chosenUse(column.index) === "secret" && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Words other than yes or no also go into Secrets.
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {names.length === 0 && (
              <p role="alert" className="border-t p-4 text-sm text-destructive">
                No column holds the names, so no row of this sheet can be
                imported.
              </p>
            )}
          </div>
        );
      })}
      {Object.keys(changed).length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            disabled={disabled}
            onClick={() => onApply(changed)}
          >
            Read again with these columns
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => setChanged({})}
          >
            Put them back
          </Button>
        </div>
      )}
    </section>
  );
}
