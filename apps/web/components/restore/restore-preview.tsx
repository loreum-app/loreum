"use client";

import { useId, useState } from "react";
import type {
  HistoryRecord,
  RestoreFlag,
  RestoreHeading,
  RestorePreviewSummary,
  RestoreSitting,
  RestoreTextChoice,
  WorldRestore,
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
import { formatHistoryDate } from "@/components/history/history-entry";
import { audienceLabel } from "@/lib/members";
import { useWorldKind } from "@/lib/project-context";
import {
  formatMoment,
  HEADINGS,
  nameOf,
  type useRestore,
} from "@/lib/restores";
import { RestoreRecords } from "./restore-records";

const listOf = (names: string[]) => new Intl.ListFormat("en").format(names);
const number = (count: number) => count.toLocaleString("en");

/** Everything a restore would do, the author's decisions, and the button. */
export function RestorePreview({
  projectSlug,
  restore,
  preview,
  work,
}: {
  projectSlug: string;
  restore: WorldRestore;
  preview: RestorePreviewSummary;
  work: ReturnType<typeof useRestore>;
}) {
  const [flag, setFlag] = useState<RestoreFlag | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { sending, choose, apply, cancel } = work;
  const undecided = preview.exposures.filter(({ choice }) => !choice).length;
  const blocked = preview.unexplained.length + preview.taken.length > 0;
  const total = preview.counts.reduce((sum, { count }) => sum + count, 0);
  const isUnchanged = total === 0 && !blocked;

  return (
    <>
      {preview.unexplained.length > 0 && (
        <section className="mt-6 rounded-md border border-destructive px-3 py-2 text-sm">
          <p>
            The world can&apos;t be restored to this time, because the history
            doesn&apos;t hold everything about these records. Choose a later
            time.
          </p>
          <Names records={preview.unexplained} />
        </section>
      )}
      {preview.taken.length > 0 && (
        <section className="mt-6 rounded-md border border-destructive px-3 py-2 text-sm">
          <p>
            The world can&apos;t be restored to this time, because a part of
            these records was deleted since and can&apos;t come back. Choose
            another time.
          </p>
          <Names records={preview.taken} />
        </section>
      )}

      <Section title="What changes">
        {isUnchanged ? (
          <p className="text-sm">
            Nothing would change, so there is nothing to restore.
            {preview.flagged.lostPictures > 0 &&
              ` Pictures of ${records(preview.flagged.lostPictures)} can't come back, because their files are gone.`}
          </p>
        ) : (
          <CountTable preview={preview} />
        )}
      </Section>

      {!isUnchanged && <Warnings preview={preview} onShow={setFlag} />}

      {preview.exposures.length > 0 && (
        <Section title="Words that are secret now">
          <p className="text-sm text-muted-foreground">
            These records had words in the open then that readers can&apos;t
            open now, because they are in a secret or in a text for authors.
            Decide for each one whether everyone who can open it may read them
            again. Loreum then works out what changes once more.
          </p>
          <ul className="mt-3 divide-y border-y">
            {preview.exposures.map(
              ({ key, record, passages, more, comesBack, choice }) => (
                <li key={key} className="py-3 text-sm">
                  <Choice<RestoreTextChoice>
                    legend={nameOf(record)}
                    value={choice}
                    disabled={sending}
                    options={
                      comesBack
                        ? [
                            ["keep", "Bring it back without showing the words"],
                            ["restore", "Bring it back and show the words"],
                          ]
                        : [
                            ["keep", "Keep the name and texts it has now"],
                            [
                              "restore",
                              "Restore the earlier ones and show the words",
                            ],
                          ]
                    }
                    onChange={(next) => void choose({ texts: { [key]: next } })}
                  >
                    <ul className="my-2 space-y-1">
                      {passages.map((passage) => (
                        <li key={passage}>
                          <q className="break-words">{passage}</q>
                        </li>
                      ))}
                      {more > 0 && <li>And {number(more)} more.</li>}
                    </ul>
                  </Choice>
                </li>
              ),
            )}
          </ul>
        </Section>
      )}

      {preview.sittings.length > 0 && (
        <Section title="Texts that were being written then">
          <p className="text-sm text-muted-foreground">
            The history keeps a text from before and after the time someone
            wrote in it, and nothing in between.
          </p>
          <ul className="mt-3 divide-y border-y">
            {preview.sittings.map(({ id, record, from, to, choice }) => (
              <li key={id} className="py-3 text-sm">
                <Choice<RestoreSitting["choice"]>
                  legend={nameOf(record)}
                  value={choice}
                  disabled={sending}
                  options={[
                    ["after", `As it was at ${formatHistoryDate(to)}`],
                    ["before", `As it was before ${formatHistoryDate(from)}`],
                  ]}
                  onChange={(next) => void choose({ sittings: { [id]: next } })}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {(!isUnchanged || preview.flagged.lostPictures > 0) && (
        <Section title="Every record">
          <RestoreRecords
            // The list of a preview that was worked out again is another one.
            key={JSON.stringify([preview.counts, preview.sittings])}
            projectSlug={projectSlug}
            restoreId={restore.id}
            flag={flag}
            onFlagCleared={() => setFlag(null)}
          />
        </Section>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-3 border-t pt-4">
        <Button
          disabled={sending || blocked || undecided > 0 || isUnchanged}
          onClick={() => setConfirming(true)}
        >
          Restore this world
        </Button>
        <Button
          variant="outline"
          disabled={sending}
          onClick={() => void cancel()}
        >
          Cancel
        </Button>
        {undecided > 0 && (
          <p className="text-sm text-muted-foreground">
            Decide first about the {undecided === 1 ? "record" : "records"} with
            words that are secret now.
          </p>
        )}
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Restore this world to {formatMoment(restore.at)}?
            </DialogTitle>
            <DialogDescription>
              This changes {number(total)} {total === 1 ? "record" : "records"}.
              Nobody can change the world while Loreum restores it. You can undo
              the restore in the history.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Go back
            </Button>
            <Button
              onClick={() => {
                setConfirming(false);
                void apply(preview.seen);
              }}
            >
              Restore this world
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mt-8">
      <h2 id={id} className="mb-2 text-lg">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Names({ records }: { records: HistoryRecord[] }) {
  return (
    <ul className="mt-1 list-disc pl-5">
      {records.map((record, index) => (
        <li key={index} className="break-words">
          {nameOf(record)}
        </li>
      ))}
    </ul>
  );
}

function CountTable({
  preview: { counts },
}: {
  preview: RestorePreviewSummary;
}) {
  const headings = (Object.keys(HEADINGS) as RestoreHeading[]).filter(
    (heading) => counts.some((count) => count.heading === heading),
  );
  const kinds = [...new Set(counts.map(({ kind }) => kind))];
  return (
    <div className="overflow-x-auto">
      <table className="w-full max-w-xl text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 font-medium">Type</th>
            {headings.map((heading) => (
              <th key={heading} className="py-1 text-right font-medium">
                {HEADINGS[heading]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y border-y">
          {kinds.map((kind) => (
            <tr key={kind}>
              <th className="py-1.5 font-normal first-letter:uppercase">
                {kind}
              </th>
              {headings.map((heading) => (
                <td key={heading} className="py-1.5 text-right">
                  {number(
                    counts.find(
                      (each) => each.kind === kind && each.heading === heading,
                    )?.count ?? 0,
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SHOW: Record<RestoreFlag, string> = {
  readable: "Show what readers can find",
  unshared: "Show whose secrets",
  lostPictures: "Show whose pictures",
};

const records = (count: number) =>
  `${number(count)} ${count === 1 ? "record" : "records"}`;

function Warnings({
  preview,
  onShow,
}: {
  preview: RestorePreviewSummary;
  onShow: (flag: RestoreFlag) => void;
}) {
  const { flagged, readers, people, writing, losesPlayer } = preview;
  const kind = useWorldKind();
  const audience = kind ? audienceLabel(kind) : "readers";
  const show = (flag: RestoreFlag, words: string) => (
    <li key={flag}>
      {words}{" "}
      <button type="button" className="underline" onClick={() => onShow(flag)}>
        {SHOW[flag]}
      </button>
    </li>
  );
  return (
    <Section title="Before you restore">
      <ul className="list-disc space-y-2 pl-5 text-sm">
        {flagged.readable > 0 &&
          show(
            "readable",
            readers === "public"
              ? `${records(flagged.readable)} will be on your public wiki again, as far as your story cutoff allows.`
              : `Your ${audience} can find ${records(flagged.readable)} again.`,
          )}
        {preview.alsoReadable.length > 0 && (
          <li>
            Your readers can&apos;t open these now, and could afterwards:{" "}
            {listOf(preview.alsoReadable)}.
          </li>
        )}
        {flagged.unshared > 0 &&
          show(
            "unshared",
            `Secrets of ${records(flagged.unshared)} will be shared with nobody until you share them again.`,
          )}
        {preview.becomesPrivate && (
          <li>
            The world becomes private, because your story cutoff can mean
            another day in the earlier calendar. Set the cutoff again before you
            publish the world.
          </li>
        )}
        {losesPlayer.map(({ character, players }) => (
          <li key={character}>
            {character} goes away, and {listOf(players)}{" "}
            {players.length === 1 ? "loses" : "lose"} this character.
          </li>
        ))}
        {preview.unsavedTexts.length > 0 && (
          <li>
            Words that couldn&apos;t be saved are lost in{" "}
            {listOf(preview.unsavedTexts.map(nameOf))}.
          </li>
        )}
        {flagged.lostPictures > 0 &&
          show(
            "lostPictures",
            `Pictures of ${records(flagged.lostPictures)} don't come back, because their files are gone.`,
          )}
        {people.length > 0 && (
          <li>
            This takes back changes by{" "}
            {listOf(
              people.map(
                ({ person, records: count }) =>
                  `${person.name} (${records(count)})`,
              ),
            )}
            .
          </li>
        )}
        {writing.length > 0 && (
          <li>
            {listOf(writing.map(({ name }) => name))}{" "}
            {writing.length === 1 ? "has" : "have"} changed something in the
            last minutes.
          </li>
        )}
        <li>
          Sharing, comments, notes, members and settings stay as they are.
        </li>
      </ul>
    </Section>
  );
}

function Choice<T extends string>({
  legend,
  value,
  options,
  disabled,
  onChange,
  children,
}: {
  legend: string;
  value: T | null;
  options: [value: T, label: string][];
  disabled: boolean;
  onChange: (value: T) => void;
  children?: React.ReactNode;
}) {
  const name = useId();
  return (
    <fieldset disabled={disabled}>
      <legend className="font-medium break-words">{legend}</legend>
      {children}
      {options.map(([option, label]) => (
        <label key={option} className="mt-1 flex items-center gap-2">
          <input
            type="radio"
            name={name}
            checked={value === option}
            onChange={() => onChange(option)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
