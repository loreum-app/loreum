"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ImportAction,
  ImportChoices,
  ImportColumnUse,
  ImportKind,
  ImportPlace,
  ImportRecord,
  ImportRecordChoice,
  ImportSource,
  WorldImport,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { useReadAgainWhile } from "@/lib/use-read-again-while";

/** The files that the file picker offers. */
export const IMPORT_FILE_TYPES = ".csv,.xlsx,.md,.markdown,.zip,.json";

export const IMPORT_SOURCES: Record<ImportSource, string> = {
  SPREADSHEET: "Spreadsheet",
  MARKDOWN: "Markdown notes",
  WORLD_ANVIL: "World Anvil export",
};

const KIND_LABELS: Record<string, [one: string, many: string]> = {
  CHARACTER: ["Character", "Characters"],
  LOCATION: ["Location", "Locations"],
  ORGANIZATION: ["Organization", "Organizations"],
  ARTICLE: ["Lore article", "Lore articles"],
};

/** A kind as people say it; a custom type is called by its name. */
export function importKindLabel(kind: ImportKind, count = 1): string {
  return KIND_LABELS[kind]?.[count === 1 ? 0 : 1] ?? kind.slice("TYPE:".length);
}

export const COLUMN_USE_LABELS: Record<ImportColumnUse, string> = {
  ignore: "Leave out",
  name: "Name",
  otherNames: "Other names",
  summary: "Summary",
  description: "Description",
  backstory: "Backstory",
  notes: "Notes",
  secrets: "Secrets",
  tags: "Tags",
  category: "Category",
  secret: "Hides the record",
  field: "A field of its own",
};

export const ACTION_LABELS: Record<ImportAction, string> = {
  create: "Create",
  update: "Update the one you have",
  another: "Make another",
  skip: "Leave out",
};

/** What the author can do with a record, given what its name clashes with. */
export function actionsFor(clash: ImportRecord["clash"]): ImportAction[] {
  if (clash === "world") return ["skip", "update", "another"];
  return [clash === "files" ? "another" : "create", "skip"];
}

export function placeLabel({ file, row, page }: ImportPlace): string {
  if (row !== undefined) return `${file}, row ${row}`;
  return page === undefined ? file : `${file}, page ${page}`;
}

/** The choices with changes to some records added to them. */
export function withRecordChoices(
  choices: ImportChoices,
  keys: readonly string[],
  change: ImportRecordChoice,
): ImportChoices {
  const records = { ...choices.records };
  for (const key of keys) records[key] = { ...records[key], ...change };
  return { ...choices, records };
}

export const isBusy = ({ state }: WorldImport) =>
  state === "READING" || state === "SAVING" || state === "UNDOING";

/** Whether nothing that the import saved is left in the world. */
export const isUndone = ({ result }: WorldImport) =>
  result !== null &&
  result.parts.length > 0 &&
  result.parts.every(({ undo }) => undo === "done");

export function timeLeftLabel(seconds: number): string {
  if (seconds < 60) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"} left`;
}

/** Which of its parts an undo takes back now. */
export function undoingLabel({
  done,
  total,
}: Pick<WorldImport["progress"], "done" | "total">): string {
  if (total < 2) return "Undoing the import";
  return `Undoing part ${Math.min(done + 1, total)} of ${total}`;
}

/**
 * One import, read again while a job works on it. `choose` sends the author's
 * choices one request at a time, so an answer never brings an older choice
 * back.
 */
export function useImport(id: string) {
  const [data, setData] = useState<WorldImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why the API refused to save. It is shown beside the button. */
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  /** The choices that the page shows, ahead of the API's answer. */
  const [choices, setChoices] = useState<ImportChoices>({});
  const [choosing, setChoosing] = useState(false);
  const waiting = useRef<ImportChoices | null>(null);
  const sending = useRef(false);

  const show = useCallback((next: WorldImport) => {
    setData(next);
    setChoices(next.choices);
  }, []);

  const reload = useCallback(
    () =>
      api<WorldImport>(`/me/imports/${id}`)
        .then((next) => {
          show(next);
          setError(null);
        })
        .catch((err: unknown) => {
          if (err instanceof ApiError && err.status === 404) setNotFound(true);
          else setError("Couldn't load this import.");
        }),
    [id, show],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  useReadAgainWhile(data !== null && isBusy(data), reload);

  const choose = useCallback(
    async (next: ImportChoices) => {
      setChoices(next);
      waiting.current = next;
      if (sending.current) return;
      sending.current = true;
      setChoosing(true);
      setSaveError(null);
      try {
        while (waiting.current) {
          const body: ImportChoices = waiting.current;
          waiting.current = null;
          const answer = await api<WorldImport>(`/me/imports/${id}/choices`, {
            method: "PUT",
            body: JSON.stringify(body),
          });
          if (!waiting.current) show(answer);
          setError(null);
        }
      } catch (err) {
        waiting.current = null;
        // Back to what the API has.
        await reload();
        setError(
          err instanceof ApiError ? err.message : "Couldn't save your choice.",
        );
      } finally {
        sending.current = false;
        setChoosing(false);
      }
    },
    [id, reload, show],
  );

  /** Starts taking the import back. Rejects with the API's refusal. */
  const undo = useCallback(async () => {
    show(await api<WorldImport>(`/me/imports/${id}/undo`, { method: "POST" }));
  }, [id, show]);

  const save = useCallback(async () => {
    setSaveError(null);
    try {
      show(
        await api<WorldImport>(`/me/imports/${id}/save`, { method: "POST" }),
      );
      setError(null);
    } catch (err) {
      setSaveError(
        err instanceof ApiError ? err.message : "Couldn't start saving.",
      );
    }
  }, [id, show]);

  return {
    data,
    choices,
    /** A choice is on its way, so the review may still change. */
    choosing,
    error,
    saveError,
    notFound,
    reload,
    choose,
    save,
    undo,
  };
}
