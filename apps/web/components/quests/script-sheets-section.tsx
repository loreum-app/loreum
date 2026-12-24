"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  NARRATOR,
  PLAYER,
  type ScriptSheetOptions,
  type ScriptSheetSummary,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox, type ComboboxOption } from "@loreum/ui/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Label } from "@loreum/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@loreum/ui/toggle-group";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { LoadFailure } from "@/components/load-failure";
import { QuestsTabs } from "@/components/quests/quests-tabs";
import { TranslationReviewDialog } from "@/components/quests/translation-review-dialog";
import { SignalDot } from "@/components/signal-panel";
import { ApiError } from "@/lib/api";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { membershipCanAuthor } from "@/lib/membership-context";
import { useMembership } from "@/lib/members";
import { failureMessage } from "@/lib/quests/api";
import { counted } from "@/lib/quests/list";
import {
  downloadedVersion,
  downloadScriptSheet,
  forgetScriptSheets,
  getScriptSheetSummary,
  languageCode,
  languageName,
  languageOptions,
  markScriptSheet,
} from "@/lib/quests/script-sheets";
import { useReadsStories } from "@/lib/quests/use-reads-stories";

type Purpose = "voice" | "translation";
type Filter = Pick<ScriptSheetOptions, "speaker" | "quest" | "conversation">;

/** What the counts of a loaded summary were asked for. */
interface Loaded {
  key: string;
  summary: ScriptSheetSummary;
}

/**
 * Whether the API gives the signed-in person sheets: the owner and active
 * Authors/GMs, also in a world that the owner's plan made read-only.
 */
function useMayDownload(): boolean {
  const { viewerReadOnly } = useProject();
  const membership = useMembership();
  return (
    viewerReadOnly !== true &&
    (membership === null || membershipCanAuthor(membership))
  );
}

/** Spreadsheets for voice actors and translators, and translations back in. */
export function ScriptSheetsSection() {
  const { project } = useProject();
  const mayRead = useReadsStories();
  const mayDownload = useMayDownload();

  if (!mayRead) {
    return (
      <p className="py-24 text-center text-muted-foreground">
        There are no voice scripts here.
      </p>
    );
  }
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <header>
        <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
          <SignalDot />
          Quests
        </p>
        <h1 className="mt-3 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em]">
          Voice and translation
        </h1>
        <p className="mt-1.5 max-w-prose text-muted-foreground">
          Spreadsheets of your quests and conversations for voice actors and
          translators.{" "}
          <Link
            href="/docs/voice-and-translation"
            className="font-medium whitespace-nowrap text-foreground underline decoration-signal decoration-2 underline-offset-4"
          >
            How it works
          </Link>
        </p>
      </header>
      <QuestsTabs projectSlug={project.slug} tab="sheets" />
      <div className="mt-7">
        {mayDownload ? (
          <Sheets projectSlug={project.slug} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Only people who can edit this world can download its scripts.
          </p>
        )}
      </div>
    </div>
  );
}

function Sheets({ projectSlug }: { projectSlug: string }) {
  // Sheets can still be downloaded, but nothing marked or uploaded.
  const readOnly = useWorldReadOnly();
  const [purpose, setPurpose] = useState<Purpose>("voice");
  const [language, setLanguage] = useState("");
  const [filter, setFilter] = useState<Filter>({});
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [changesOnly, setChangesOnly] = useState(false);
  const [secrets, setSecrets] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<"mark" | "forget" | null>(null);
  const [upload, setUpload] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const secretsHint = useId();

  const translating = purpose === "translation";
  const options: ScriptSheetOptions = {
    ...filter,
    ...(translating && language && { language }),
  };
  const key = JSON.stringify(options);

  useEffect(() => {
    let stale = false;
    getScriptSheetSummary(projectSlug, JSON.parse(key) as ScriptSheetOptions)
      .then((summary) => {
        if (stale) return;
        setLoaded({ key, summary });
        setFailed(false);
      })
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [projectSlug, key, reloads]);

  const reload = () => {
    setFailed(false);
    setReloads((count) => count + 1);
  };
  if (failed) {
    return (
      <LoadFailure message="Couldn't load the scripts." onRetry={reload} />
    );
  }
  if (!loaded) {
    return <p className="text-sm text-muted-foreground">Loading...</p>;
  }

  const { summary } = loaded;
  // The choices stay the same while the counts of a new filter load.
  const counts = loaded.key === key ? summary.counts : null;
  const isMarked = translating
    ? summary.languages.includes(language)
    : summary.hasRecorded;
  const say = (message: string | null) => {
    setError(null);
    setNotice(message);
  };
  const choose = (fields: Filter) => {
    say(null);
    setFilter((current) => ({ ...current, ...fields }));
  };

  const download = async () => {
    setDownloading(true);
    say(null);
    try {
      await downloadScriptSheet(projectSlug, {
        ...options,
        changesOnly,
        secrets,
      });
      // The file can hold newer texts than the page counted.
      reload();
    } catch (failure) {
      setError(failureMessage(failure, "download the sheet"));
    } finally {
      setDownloading(false);
    }
  };
  const mark = async () => {
    const { saved } = await markScriptSheet(projectSlug, {
      ...options,
      version: summary.version,
    }).catch((failure: unknown) => {
      // The dialog then shows what changed, and asks again.
      if (failure instanceof ApiError && failure.status === 409) reload();
      throw failure;
    });
    say(
      `Marked ${counted(saved, "change")} as ${translating ? "sent" : "recorded"}. You can undo this from the world's history.`,
    );
    reload();
  };
  const forget = async () => {
    await forgetScriptSheets(projectSlug, options.language);
    say(
      `${translating ? `Deleted ${languageName(language)}` : "Forgot what was recorded"}. You can undo this from the world's history.`,
    );
    reload();
  };

  const downloaded = downloadedVersion(projectSlug, options);
  const nothingToMark =
    !counts || counts.added + counts.changed + counts.removed === 0;
  const rows = counts
    ? changesOnly
      ? counts.added + counts.changed + counts.removed
      : counts.texts + counts.removed
    : 0;

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <ToggleGroup
          aria-label="What the sheet is for"
          variant="outline"
          value={[purpose]}
          onValueChange={([next]) => {
            if (!next) return;
            setPurpose(next as Purpose);
            say(null);
          }}
        >
          <ToggleGroupItem value="voice">Voice script</ToggleGroupItem>
          <ToggleGroupItem value="translation">Translation</ToggleGroupItem>
        </ToggleGroup>
        {translating && (
          <LanguagePicker
            used={summary.languages}
            value={language}
            onChange={(code) => {
              setLanguage(code);
              say(null);
            }}
            onProblem={(message) => {
              say(null);
              setError(message);
            }}
          />
        )}
      </div>

      {translating && !readOnly && (
        <section
          aria-label="Upload a translation"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm"
        >
          <p className="min-w-0 flex-1 basis-64">
            <span className="font-medium">Got a filled sheet back?</span>{" "}
            <span className="text-muted-foreground">
              Upload it to check the translations before you save them. Loreum
              reads the language from the sheet.
            </span>
          </p>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx"
            aria-label="Translation sheet"
            hidden
            onChange={(event) => {
              const [file] = event.target.files ?? [];
              event.target.value = "";
              say(null);
              if (file) setUpload(file);
            }}
          />
          <Button variant="outline" onClick={() => fileInput.current?.click()}>
            Upload translations
          </Button>
        </section>
      )}

      {translating && !language ? (
        <p className="text-sm text-muted-foreground">
          Choose a language to download a sheet for its translator.
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <FilterField
              label="Speaker"
              everything="Everyone"
              value={filter.speaker}
              options={[
                { value: NARRATOR, label: "Narrator" },
                {
                  value: PLAYER,
                  label: "Player",
                  sublabel: "The player's replies",
                },
                ...summary.speakers.map(({ key, name }) => ({
                  value: key,
                  label: name,
                })),
              ]}
              onChange={(speaker) => choose({ speaker })}
            />
            <FilterField
              label="Quest"
              everything="All quests"
              value={filter.quest}
              options={byId(summary.quests)}
              onChange={(quest) => choose({ quest })}
            />
            <FilterField
              label="Conversation"
              everything="All conversations"
              value={filter.conversation}
              options={byId(summary.conversations)}
              onChange={(conversation) => choose({ conversation })}
            />
          </div>

          <div className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
            <Counts
              counts={counts}
              translating={translating}
              isMarked={isMarked}
            />
            <div className="space-y-2.5 text-sm">
              <label className="flex w-fit cursor-pointer items-center gap-2">
                <Checkbox
                  checked={changesOnly}
                  onCheckedChange={setChangesOnly}
                />
                Only what is new, changed, or removed
              </label>
              <div>
                <label className="flex w-fit cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={secrets}
                    onCheckedChange={setSecrets}
                    aria-describedby={secretsHint}
                  />
                  Include secrets
                </label>
                <p
                  id={secretsHint}
                  className="mt-1 pl-6 text-[13px] text-muted-foreground"
                >
                  {translating
                    ? "Who secret speakers are."
                    : "Who secret speakers are, and your notes on how characters speak."}{" "}
                  The lines themselves are always in the sheet, so check who you
                  share it with.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                disabled={downloading || rows === 0}
                onClick={() => void download()}
              >
                {downloading ? "Preparing..." : "Download spreadsheet"}
              </Button>
              {!readOnly && (
                <Button
                  variant="outline"
                  disabled={nothingToMark}
                  onClick={() => {
                    say(null);
                    setAsking("mark");
                    reload();
                  }}
                >
                  {translating ? "Mark as sent" : "Mark as recorded"}
                </Button>
              )}
              {isMarked && !readOnly && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    say(null);
                    setAsking("forget");
                  }}
                >
                  {translating
                    ? `Delete ${languageName(language)}`
                    : "Forget recordings"}
                </Button>
              )}
            </div>
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p role="status" className="text-sm empty:hidden">
        {notice}
      </p>

      {asking === "mark" && counts && (
        <MarkDialog
          translating={translating}
          counts={counts}
          download={
            downloaded === null
              ? "none"
              : downloaded === summary.version
                ? "current"
                : "older"
          }
          onDownload={() => {
            setAsking(null);
            void download();
          }}
          onMark={mark}
          onClose={() => {
            setAsking(null);
            // After a refusal, the counts show what changed.
            reload();
          }}
        />
      )}
      <ConfirmDeleteDialog
        open={asking === "forget"}
        onOpenChange={(open) => !open && setAsking(null)}
        title={
          translating
            ? `Delete ${languageName(language)}`
            : "Forget what was recorded"
        }
        description={
          translating
            ? `Loreum deletes every ${languageName(language)} translation of this world and forgets what was sent. You can undo this from the world's history.`
            : "Every line counts as new again in the next script. You can undo this from the world's history."
        }
        confirmLabel={translating ? "Delete" : "Forget"}
        onConfirm={forget}
      />
      {upload && (
        <TranslationReviewDialog
          projectSlug={projectSlug}
          file={upload}
          onClose={() => setUpload(null)}
          onSaved={(saved, code) => {
            setUpload(null);
            setLanguage(code);
            say(
              `Saved ${counted(saved, "translation")} in ${languageName(code)}. You can undo this from the world's history.`,
            );
            reload();
          }}
        />
      )}
    </div>
  );
}

function MarkDialog({
  translating,
  counts,
  download,
  onDownload,
  onMark,
  onClose,
}: {
  translating: boolean;
  counts: SheetCounts;
  /** Whether the last sheet downloaded here holds the texts as they are. */
  download: "none" | "current" | "older";
  onDownload: () => void;
  onMark: () => Promise<void>;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = translating ? "Mark as sent" : "Mark as recorded";
  const sheet = translating ? "sheet" : "script";
  const texts = translating ? "texts" : "lines";

  const mark = async () => {
    setSaving(true);
    setError(null);
    try {
      await onMark();
      onClose();
    } catch (failure) {
      setError(failureMessage(failure, "mark these"));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {translating
              ? "Later sheets show what you add, change, or remove after this. Mark a sheet when you send it to the translator."
              : "Later scripts show what you add, change, or remove after this. Mark a script when you send it to the actors."}
          </DialogDescription>
        </DialogHeader>
        <p>
          With the filters you chose, this covers{" "}
          {counted(
            counts.added + counts.changed + counts.removed,
            translating ? "text" : "line",
          )}
          : {countsPhrase(counts)}.
          {translating &&
            counts.removed > 0 &&
            " Translations of removed texts are deleted."}
        </p>
        {download === "none" && (
          <p className="text-muted-foreground">
            You haven&apos;t downloaded this {sheet} in this browser. This marks
            the {texts} as they are now.
          </p>
        )}
        {download === "older" && (
          <p className="rounded-lg border border-signal/60 p-3">
            Something changed after you downloaded this {sheet}. If you mark the{" "}
            {texts} as they are now, later {sheet}s won&apos;t show that change.
            Download the {sheet} again to send the newest {texts}.
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant={download === "older" ? "outline" : "default"}
            onClick={() => void mark()}
            disabled={saving || countsPhrase(counts) === ""}
          >
            {saving
              ? "Marking..."
              : download === "older"
                ? "Mark as they are now"
                : label}
          </Button>
          {download === "older" && (
            <Button onClick={onDownload} disabled={saving}>
              Download again
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const byId = (rows: { id: string; name: string }[]): ComboboxOption[] =>
  rows.map(({ id, name }) => ({ value: id, label: name }));

function FilterField({
  label,
  everything,
  value,
  options,
  onChange,
}: {
  label: string;
  /** What an empty filter covers. */
  everything: string;
  value: string | undefined;
  options: ComboboxOption[];
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Combobox
        id={id}
        options={options}
        value={value ?? ""}
        onValueChange={(next) => onChange(next || undefined)}
        placeholder={everything}
        clearLabel={everything}
        className="w-full"
      />
    </div>
  );
}

function LanguagePicker({
  used,
  value,
  onChange,
  onProblem,
}: {
  used: readonly string[];
  value: string;
  onChange: (code: string) => void;
  onProblem: (message: string) => void;
}) {
  const id = useId();
  const options = languageOptions(
    value && !used.includes(value) ? [...used, value] : used,
  );
  return (
    <div className="w-full space-y-2 sm:w-64">
      <Label htmlFor={id}>Language</Label>
      <Combobox
        id={id}
        options={options}
        value={value}
        onValueChange={(code) => code && onChange(code)}
        placeholder="Choose a language"
        searchPlaceholder="Name or code, such as pt-BR"
        createLabel="Use the code"
        createNeedsQuery
        onCreate={(typed) => {
          const code = languageCode(typed);
          if (code) onChange(code);
          else {
            onProblem(
              `"${typed}" isn't a language code. Type one such as fr or pt-BR.`,
            );
          }
        }}
        className="w-full"
      />
    </div>
  );
}

type SheetCounts = ScriptSheetSummary["counts"];

/** "3 new, 1 changed, and 2 removed". */
function countsPhrase({ added, changed, removed }: SheetCounts): string {
  const parts = [
    ...(added ? [`${added} new`] : []),
    ...(changed ? [`${changed} changed`] : []),
    ...(removed ? [`${removed} removed`] : []),
  ];
  return new Intl.ListFormat("en").format(parts);
}

function Counts({
  counts,
  translating,
  isMarked,
}: {
  counts: SheetCounts | null;
  translating: boolean;
  /** Whether the world has marked anything as recorded, or as sent. */
  isMarked: boolean;
}) {
  if (!counts) {
    return (
      <p className="text-sm text-muted-foreground" aria-busy="true">
        Counting...
      </p>
    );
  }
  const { texts, translated, outOfDate } = counts;
  const since = countsPhrase(counts);
  const mark = translating ? "sent" : "recorded";
  return (
    <div>
      <p className="font-medium">
        {counted(texts, translating ? "text" : "line")}
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {texts === 0 && !since
          ? "Nothing matches these filters."
          : !isMarked
            ? `None marked as ${mark} yet.`
            : `${since || "Nothing changed"} since they were last marked as ${mark}.`}
        {translating &&
          texts > 0 &&
          ` ${translated} translated${outOfDate ? `, ${outOfDate} out of date` : ""}.`}
      </p>
    </div>
  );
}
