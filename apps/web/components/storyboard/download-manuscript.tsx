"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import {
  partNouns,
  WORK_FORMAT_RULES,
  type ManuscriptDownload,
  type WorkFormat,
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
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { ApiError, downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

interface DownloadManuscriptProps {
  projectSlug: string;
  work: { slug: string; title: string; format: WorkFormat };
  /** The work's parts, in order. */
  chapters: { id: string; title: string; sequenceNumber: number }[];
}

/** Opens the choices for downloading a work as a Word or EPUB file. */
export function DownloadManuscriptButton(props: DownloadManuscriptProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Download />
        Download
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DownloadManuscriptForm {...props} onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Languages to choose from, besides the browser's own. */
const LANGUAGES =
  "en-US en-GB ar cs da de el es fa fi fr he hi hu id it ja ko nb nl pl pt-BR pt-PT ro ru sv th tr uk vi zh-Hans zh-Hant".split(
    " ",
  );

/** The languages with their names, the browser's own first. */
function languageChoices(): { tag: string; name: string }[] {
  const own = navigator.language || "en-US";
  const names = new Intl.DisplayNames(undefined, { type: "language" });
  const named = (tag: string) => ({ tag, name: names.of(tag) ?? tag });
  return [
    named(own),
    ...LANGUAGES.filter((tag) => tag !== own)
      .map(named)
      .sort((a, b) => a.name.localeCompare(b.name)),
  ];
}

function DownloadManuscriptForm({
  projectSlug,
  work,
  chapters,
  onDone,
}: DownloadManuscriptProps & { onDone: () => void }) {
  const { user } = useAuth();
  const { part } = WORK_FORMAT_RULES[work.format];
  const nouns = partNouns(work.format);
  const [format, setFormat] = useState<ManuscriptDownload["format"]>("docx");
  const [layout, setLayout] =
    useState<ManuscriptDownload["layout"]>("standard");
  const [headings, setHeadings] =
    useState<ManuscriptDownload["headings"]>("numbered");
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [author, setAuthor] = useState("");
  const [languages] = useState(languageChoices);
  const [language, setLanguage] = useState(languages[0]!.tag);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const suggestedAuthor = user?.displayName?.trim();
  const chapterIds = chapters
    .filter((chapter) => chosen.has(chapter.id))
    .map((chapter) => chapter.id);
  const nothingChosen = choosing && chapterIds.length === 0;

  const toggle = (id: string, checked: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nothingChosen || preparing) return;
    setPreparing(true);
    setError(null);
    const download: ManuscriptDownload = {
      work: work.slug,
      format,
      layout,
      headings,
      ...(choosing ? { chapterIds } : {}),
      author: author.trim(),
      language,
    };
    try {
      await downloadFile(
        `/projects/${projectSlug}/export/manuscript`,
        `${work.slug}.${format}`,
        { method: "POST", body: JSON.stringify(download) },
      );
      onDone();
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? err.message
          : "The download stopped before it finished. Try again.",
      );
    } finally {
      setPreparing(false);
    }
  };

  return (
    <form onSubmit={handleSubmit}>
      <DialogHeader>
        <DialogTitle>Download {work.title}</DialogTitle>
        <DialogDescription>
          The file has your {nouns.many}&apos; text and pictures, with links as
          plain words. Comments, notes, summaries, scene titles, and secret
          sections are left out, and so are {nouns.many} without text and
          pictures from other websites.
        </DialogDescription>
      </DialogHeader>

      <div className="mt-4 space-y-5">
        <Choice
          legend="File"
          name="manuscript-format"
          value={format}
          onChange={setFormat}
          options={[
            { value: "docx", label: "Word", note: "To edit or submit" },
            { value: "epub", label: "EPUB", note: "To read as an e-book" },
          ]}
        />
        {format === "docx" && (
          <Choice
            legend="Layout"
            name="manuscript-layout"
            value={layout}
            onChange={setLayout}
            options={[
              {
                value: "standard",
                label: "Standard manuscript",
                note: "Double spaced, as agents and editors ask for",
              },
              {
                value: "plain",
                label: "Plain",
                note: "Closer lines, for reading",
              },
            ]}
          />
        )}
        <div className="space-y-2">
          <Choice
            legend={WORK_FORMAT_RULES[work.format].parts}
            name="manuscript-chapters"
            value={choosing ? "chosen" : "all"}
            onChange={(value) => setChoosing(value === "chosen")}
            options={[
              { value: "all", label: "All" },
              { value: "chosen", label: `Chosen ${nouns.many}` },
            ]}
          />
          {choosing && (
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-3">
              {chapters.map((chapter) => (
                <li key={chapter.id}>
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={chosen.has(chapter.id)}
                      onCheckedChange={(checked) => toggle(chapter.id, checked)}
                    />
                    {chapter.sequenceNumber}. {chapter.title}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Choice
          legend="Headings"
          name="manuscript-headings"
          value={headings}
          onChange={setHeadings}
          options={[
            { value: "numbered", label: `${part} number and title` },
            { value: "titles", label: "Title only" },
          ]}
        />
        <div className="space-y-2">
          <Label htmlFor="manuscript-author">Author name (optional)</Label>
          <Input
            id="manuscript-author"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            maxLength={200}
            autoComplete="off"
          />
          {suggestedAuthor && author !== suggestedAuthor && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setAuthor(suggestedAuthor)}
            >
              Use {suggestedAuthor}
            </Button>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="manuscript-language">Language of the text</Label>
          <Select
            value={language}
            onValueChange={(value) => value && setLanguage(value)}
          >
            <SelectTrigger id="manuscript-language" className="w-full">
              <SelectValue>
                {languages.find(({ tag }) => tag === language)?.name}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {languages.map(({ tag, name }) => (
                <SelectItem key={tag} value={tag}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <DialogFooter className="mt-4">
        <Button type="submit" disabled={preparing || nothingChosen}>
          {preparing ? "Preparing..." : "Download"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A small set of choices as radio cards. */
function Choice<T extends string>({
  legend,
  name,
  value,
  onChange,
  options,
}: {
  legend: string;
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; note?: string }[];
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm leading-none font-medium">
        {legend}
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-start gap-2.5 rounded-lg border bg-card px-3 py-2 text-sm transition-colors hover:border-foreground/20 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={name}
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              aria-label={option.label}
              aria-describedby={
                option.note ? `${name}-${option.value}-note` : undefined
              }
            />
            <span>
              {option.label}
              {option.note && (
                <span
                  id={`${name}-${option.value}-note`}
                  className="block text-muted-foreground"
                >
                  {option.note}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
