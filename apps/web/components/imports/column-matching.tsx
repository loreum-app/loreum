"use client";

import { useId, useState } from "react";
import type {
  ImportChoices,
  ImportColumn,
  ImportColumnUse,
  ImportKind,
  ImportTable,
  ImportTableChoice,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { columnUseGroups, unusedColumnReason } from "@/lib/imports";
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
        Each line is a column of your spreadsheet, and beside it is where its
        values go in Loreum. Loreum matched them by their headings, so change
        what isn&apos;t right. Two columns that go into Name, such as a first
        and a last name, make one name.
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
            <table className="w-full table-fixed text-left text-sm">
              <caption className="sr-only">Columns of {label}</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">Your column</th>
                  <th className="hidden px-4 py-2 font-medium sm:table-cell">
                    First values
                  </th>
                  <th className="w-52 px-4 py-2 font-medium sm:w-72">
                    Where it goes in Loreum
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y border-t">
                {table.columns.map((column) => (
                  <ColumnRow
                    key={column.index}
                    column={column}
                    kind={kind}
                    use={chosenUse(column.index)}
                    disabled={disabled}
                    onChange={(use) =>
                      change(table.id, { columns: { [column.index]: use } })
                    }
                  />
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

/** One column of the spreadsheet, with a menu of the places its values can go. */
function ColumnRow({
  column: { heading, samples },
  kind,
  use,
  disabled,
  onChange,
}: {
  column: ImportColumn;
  kind: ImportKind;
  use: ImportColumnUse;
  disabled: boolean;
  onChange: (use: ImportColumnUse) => void;
}) {
  const id = useId();
  const groups = columnUseGroups(kind, heading, use);
  const options = groups.flatMap((group) => group.options);
  const firstValues = samples.join(", ");
  const note =
    use === "secret"
      ? "When Loreum can't tell what a value means, it hides the record and puts the value in Secrets."
      : unusedColumnReason(kind, use);

  return (
    <tr>
      <th className="px-4 py-2 font-normal">
        <span className="block truncate" title={heading}>
          {heading}
        </span>
        <span className="block truncate text-xs text-muted-foreground sm:hidden">
          {firstValues}
        </span>
      </th>
      <td className="hidden truncate px-4 py-2 text-muted-foreground sm:table-cell">
        {firstValues}
      </td>
      <td className="px-4 py-2">
        <Select
          value={use}
          disabled={disabled}
          onValueChange={(next) => {
            const option = options.find((one) => one.use === next);
            if (option) onChange(option.use);
          }}
        >
          <SelectTrigger
            aria-label={`Where ${heading} goes`}
            aria-describedby={note ? `${id}-note` : undefined}
            className="w-full"
          >
            <SelectValue className="min-w-0">
              <span className="truncate">
                {options.find((one) => one.use === use)?.label}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent
            align="end"
            alignItemWithTrigger={false}
            className="w-72 max-w-(--available-width)"
          >
            {groups.map((group) => (
              <SelectGroup key={group.label}>
                <SelectLabel>{group.label}</SelectLabel>
                {group.options.map((option) => (
                  <SelectItem
                    key={option.use}
                    value={option.use}
                    label={option.label}
                    aria-label={option.label}
                    aria-describedby={
                      option.hint ? `${id}-${option.use}` : undefined
                    }
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.hint && (
                        <span
                          id={`${id}-${option.use}`}
                          className="block text-xs whitespace-normal text-muted-foreground"
                        >
                          {option.hint}
                        </span>
                      )}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        {note && (
          <p id={`${id}-note`} className="mt-1 text-xs text-muted-foreground">
            {note}
          </p>
        )}
      </td>
    </tr>
  );
}
