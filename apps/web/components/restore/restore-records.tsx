"use client";

import { useEffect, useId, useState } from "react";
import { Check } from "lucide-react";
import {
  RESTORE_PAGE,
  type RestoreFlag,
  type RestoreHeading,
  type RestoreRecordList,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Toggle } from "@loreum/ui/toggle";
import { ChangeList } from "@/components/history/history-entry";
import { ApiError } from "@/lib/api";
import { fetchRestoreRecords, HEADINGS, nameOf } from "@/lib/restores";

const FLAGS: Record<RestoreFlag, string> = {
  readable: "Readers can see it",
  unshared: "Secrets shared with nobody",
  lostPictures: "Missing pictures",
};

const ALL = "all";
const HEADING_ITEMS = [
  { value: ALL, label: "All changes" },
  ...Object.entries(HEADINGS).map(([value, label]) => ({ value, label })),
];

/** The records of a preview, a page at a time. */
export function RestoreRecords({
  projectSlug,
  restoreId,
  flagged,
}: {
  projectSlug: string;
  restoreId: string;
  /** How many records have each warning. */
  flagged: Record<RestoreFlag, number>;
}) {
  const searchId = useId();
  const [heading, setHeading] = useState<RestoreHeading | typeof ALL>(ALL);
  /** Lists only the records with this warning. */
  const [flag, setFlag] = useState<RestoreFlag | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [list, setList] = useState<RestoreRecordList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(
      () => {
        fetchRestoreRecords(projectSlug, restoreId, {
          heading: heading === ALL ? undefined : heading,
          flag: flag ?? undefined,
          q: search.trim() || undefined,
          offset: page * RESTORE_PAGE,
        }).then(
          (found) => {
            if (stale) return;
            setList(found);
            setError(null);
          },
          (err: unknown) => {
            if (stale) return;
            setError(
              err instanceof ApiError
                ? err.message
                : "Couldn't load the records",
            );
          },
        );
      },
      search ? 250 : 0,
    );
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [projectSlug, restoreId, heading, flag, search, page]);

  const pages = list ? Math.ceil(list.total / RESTORE_PAGE) : 0;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Select
          items={HEADING_ITEMS}
          value={heading}
          onValueChange={(value) => {
            setHeading((value as RestoreHeading | null) ?? ALL);
            setPage(0);
          }}
        >
          <SelectTrigger className="w-44" aria-label="What happens to them">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HEADING_ITEMS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label htmlFor={searchId} className="sr-only">
          Search by name
        </label>
        <Input
          id={searchId}
          type="search"
          placeholder="Search by name"
          className="w-56"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(0);
          }}
        />
        {(Object.keys(FLAGS) as RestoreFlag[])
          .filter((each) => flagged[each] > 0)
          .map((each) => (
            <Toggle
              key={each}
              variant="outline"
              pressed={flag === each}
              onPressedChange={(pressed) => {
                setFlag(pressed ? each : null);
                setPage(0);
              }}
              className="aria-pressed:border-signal"
            >
              {flag === each && <Check />}
              {FLAGS[each]} ({flagged[each].toLocaleString("en")})
            </Toggle>
          ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {list?.total === 0 && (
        <p className="text-sm text-muted-foreground">No records match.</p>
      )}
      <ul className="space-y-2">
        {list?.records.map(({ id, heading: what, record, flags, ...rest }) => (
          <li key={id} className="rounded-md border px-3 py-2 text-sm">
            <p className="break-words">
              <span className="font-medium">{nameOf(record)}</span>{" "}
              <span className="text-muted-foreground">
                {HEADINGS[what].toLowerCase()}
                {rest.parts && `, with ${rest.parts}`}
              </span>
            </p>
            {flags.map((each) => (
              <p key={each} className="text-xs text-muted-foreground">
                {FLAGS[each]}
              </p>
            ))}
            {rest.changes.length > 0 && <ChangeList changes={rest.changes} />}
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-2 text-sm">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span className="text-muted-foreground">
            {page + 1} / {pages}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={page + 1 >= pages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </>
  );
}
