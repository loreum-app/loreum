"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  KNOWLEDGE_NOTE_MAX,
  type EntityListItem,
  type TimelineEvent,
  type WorldMembersResponse,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { PopoverTitle } from "@loreum/ui/popover";
import { EventPicker } from "@/components/workspace/event-picker";
import { api, ApiError } from "@/lib/api";
import {
  listNames,
  recipientKey,
  recipientName,
  type GrantDraft,
  type RecipientDraft,
} from "@/lib/knowledge";
import type { SavedGrants } from "@/lib/knowledge-store";
import type { WorldMembers } from "./who-knows";

interface WhoKnowsPanelProps {
  id: string;
  projectSlug: string;
  question: string;
  /** Whether the world is played at a table, so records can be shared with players. */
  hasPlayers: boolean;
  /** A section is never known to everyone, so the choice is left out. */
  alwaysSecret: boolean;
  secret: boolean;
  grants: GrantDraft[];
  saved: SavedGrants;
  onRetry: () => void;
  commitNotesOnBlur: boolean;
  onSecretChange: (secret: boolean) => void;
  /** Adds a grant, or replaces its recipient's. */
  onSet: (grant: GrantDraft) => void;
  onRemove: (recipient: RecipientDraft) => void;
}

/** The panel of the "Who knows this?" control. */
export function WhoKnowsPanel({
  id,
  question,
  hasPlayers,
  alwaysSecret,
  secret,
  onSecretChange,
  ...grantsProps
}: WhoKnowsPanelProps) {
  const { grants, saved, onRetry } = grantsProps;
  const audience = hasPlayers ? "players" : "readers";
  const choice = (value: boolean, title: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="radio"
        name={`${id}-secret`}
        checked={secret === value}
        onChange={() => onSecretChange(value)}
        aria-describedby={`${id}-${title}`}
        aria-label={title}
        className="mt-1 accent-primary"
      />
      <span>
        <span className="block font-medium">{title}</span>
        <span
          id={`${id}-${title}`}
          className="block text-xs text-muted-foreground"
        >
          {hint}
        </span>
      </span>
    </label>
  );

  return (
    <>
      <PopoverTitle>{question}</PopoverTitle>
      {alwaysSecret ? (
        <p className="text-xs text-muted-foreground">
          Secret text is hidden from {audience} and the public wiki. To show it
          to everyone, choose &ldquo;Make ordinary text&rdquo; while you edit
          the text.
        </p>
      ) : (
        <fieldset className="space-y-2">
          <legend className="sr-only">{question}</legend>
          {choice(
            true,
            "Secret",
            `Hidden from ${audience} and the public wiki.`,
          )}
          {choice(false, "Everyone", "Not secret.")}
        </fieldset>
      )}
      {!secret
        ? grants.length > 0 && (
            <p className="text-xs text-muted-foreground">
              If you make it secret again,{" "}
              {listNames(
                grants.map((g) =>
                  g.audience === "ALL_PLAYERS"
                    ? "all players"
                    : recipientName(g),
                ),
              )}{" "}
              will still know it.
            </p>
          )
        : saved.state !== "unavailable" && (
            <div className="space-y-3 border-t pt-3">
              {saved.state === "loading" && (
                <p className="text-xs text-muted-foreground">Loading...</p>
              )}
              {saved.state === "failed" && (
                <Problem message={saved.message} onRetry={onRetry} />
              )}
              {saved.state === "loaded" && (
                <Grants id={id} hasPlayers={hasPlayers} {...grantsProps} />
              )}
            </div>
          )}
    </>
  );
}

function Problem({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className="space-y-1.5 text-xs text-destructive">
      <p>{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

interface Choices {
  characters: EntityListItem[];
  events: TimelineEvent[];
  players: WorldMembers;
}

/** What the panel's pickers offer. The members are only for a table's world. */
function useChoices(projectSlug: string, hasPlayers: boolean) {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const base = `/projects/${projectSlug}`;
    Promise.all([
      api<EntityListItem[]>(`${base}/entities?type=CHARACTER`),
      api<TimelineEvent[]>(`${base}/timeline`),
      hasPlayers ? api<WorldMembersResponse>(`${base}/members`) : null,
    ]).then(
      ([characters, events, world]) => {
        if (!current) return;
        setChoices({
          characters,
          events,
          players: world?.members.filter((m) => m.role === "PLAYER") ?? [],
        });
        setError(null);
      },
      (err: unknown) => {
        if (!current) return;
        setError(
          err instanceof ApiError
            ? `Couldn't load who to choose from: ${err.message}`
            : "Couldn't load who to choose from. Check your connection.",
        );
      },
    );
    return () => {
      current = false;
    };
  }, [projectSlug, hasPlayers, attempt]);

  return { choices, error, retry: () => setAttempt((n) => n + 1) };
}

const NEW_GRANT = { character: null, member: null, from: null, note: null };

function Grants({
  id,
  projectSlug,
  hasPlayers,
  grants,
  onSet,
  onRemove,
  commitNotesOnBlur,
}: Pick<
  WhoKnowsPanelProps,
  | "id"
  | "projectSlug"
  | "hasPlayers"
  | "grants"
  | "onSet"
  | "onRemove"
  | "commitNotesOnBlur"
>) {
  const { choices, error, retry } = useChoices(projectSlug, hasPlayers);
  const characters = grants.filter((g) => g.audience === "CHARACTER");
  const members = grants.filter((g) => g.audience === "MEMBER");
  const everyPlayer = grants.find((g) => g.audience === "ALL_PLAYERS");
  const events = choices?.events ?? [];

  const playersOf = (characterId: string) =>
    (choices?.players ?? [])
      .filter((m) => m.characters.some((c) => c.id === characterId))
      .map((m) => m.name)
      .join(", ");
  const note = (grant: GrantDraft) => (
    <NoteField
      // Another grant's note never shows in this field.
      key={recipientKey(grant)}
      name={recipientName(grant)}
      note={grant.note}
      onChange={(text) => onSet({ ...grant, note: text })}
      commitOnBlur={commitNotesOnBlur}
    />
  );
  /** Says that a saved grant holds only from later on. */
  const waiting = (grant: GrantDraft) =>
    hasPlayers &&
    grant.active === false &&
    grant.from && (
      <p className="text-xs text-muted-foreground">
        {grant.from.eventId === null && grant.from.date === null
          ? "The event this starts from was deleted, so it stays hidden. Choose another event."
          : `Starts when the players' present reaches ${grant.from.label}.`}
      </p>
    );

  return (
    <>
      <section aria-label="Known by" className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">Known by</h3>
        {characters.map((grant) => {
          const name = recipientName(grant);
          const players = playersOf(grant.character?.id ?? "");
          const fromId = `${id}-from-${grant.character?.id}`;
          return (
            <Row
              key={recipientKey(grant)}
              title={players ? `${name} (${players})` : name}
              name={name}
              onRemove={() => onRemove(grant)}
            >
              <div className="flex items-center gap-2">
                <Label
                  htmlFor={fromId}
                  className="shrink-0 text-xs font-normal text-muted-foreground"
                >
                  <span className="sr-only">{`When ${name} knows it from`}</span>
                  <span aria-hidden>from</span>
                </Label>
                <EventPicker
                  id={fromId}
                  className="min-w-0 flex-1"
                  events={events}
                  placeholder="The start"
                  clearLabel="From the start"
                  kept={grant.from}
                  value={grant.from ? (grant.from.eventId ?? KEPT_DATE) : ""}
                  onValueChange={(eventId) => {
                    if (eventId === (grant.from?.eventId ?? KEPT_DATE)) return;
                    const event = events.find((e) => e.id === eventId);
                    onSet({
                      ...grant,
                      from: event
                        ? {
                            eventId: event.id,
                            label: event.name,
                            date: event.date,
                            dateWritten: event.dateWritten ?? null,
                          }
                        : null,
                      active: undefined,
                    });
                  }}
                />
              </div>
              {waiting(grant)}
              {note(grant)}
            </Row>
          );
        })}
        <Combobox
          id={`${id}-add-character`}
          options={(choices?.characters ?? [])
            .filter((c) => !characters.some((g) => g.character?.id === c.id))
            .map((c) => ({
              value: c.id,
              label: c.name,
              sublabel: playersOf(c.id) || undefined,
            }))}
          value=""
          placeholder="Add a character"
          searchPlaceholder="Search characters..."
          emptyMessage={
            choices ? "No more characters to add." : "Loading characters..."
          }
          onValueChange={(characterId) => {
            const chosen = choices?.characters.find(
              (c) => c.id === characterId,
            );
            if (!chosen) return;
            onSet({
              ...NEW_GRANT,
              audience: "CHARACTER",
              character: {
                id: chosen.id,
                name: chosen.name,
                slug: chosen.slug,
              },
            });
          }}
        />
        <p className="text-xs text-muted-foreground">
          {hasPlayers
            ? "A character's player can read what the character knows."
            : "This records what a character knows in the story. Readers still can't see it."}
        </p>
      </section>

      {/* A world that is no longer a tabletop game keeps what it shared, so
          it still shows here to be removed. */}
      {(hasPlayers || members.length > 0 || everyPlayer) && (
        <section aria-label="Shared with" className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            Shared with
          </h3>
          {(hasPlayers || everyPlayer) && (
            <label className="flex items-center gap-2">
              <Checkbox
                checked={everyPlayer !== undefined}
                onCheckedChange={(shared) => {
                  if (shared) onSet({ ...NEW_GRANT, audience: "ALL_PLAYERS" });
                  else if (everyPlayer) onRemove(everyPlayer);
                }}
              />
              All players
            </label>
          )}
          {everyPlayer && waiting(everyPlayer)}
          {everyPlayer && note(everyPlayer)}
          {members.map((grant) => (
            <Row
              key={recipientKey(grant)}
              title={recipientName(grant)}
              name={recipientName(grant)}
              onRemove={() => onRemove(grant)}
            >
              {waiting(grant)}
              {note(grant)}
            </Row>
          ))}
          {hasPlayers && (
            <Combobox
              id={`${id}-add-player`}
              options={(choices?.players ?? []).flatMap((m) =>
                m.id === null || members.some((g) => g.member?.id === m.id)
                  ? []
                  : [
                      {
                        value: m.id,
                        label: m.name,
                        sublabel:
                          m.characters.map((c) => c.name).join(", ") ||
                          undefined,
                      },
                    ],
              )}
              value=""
              placeholder="Add a player"
              searchPlaceholder="Search players..."
              emptyMessage={
                choices ? "No more players to add." : "Loading players..."
              }
              onValueChange={(memberId) => {
                const chosen = choices?.players.find((m) => m.id === memberId);
                if (!chosen) return;
                onSet({
                  ...NEW_GRANT,
                  audience: "MEMBER",
                  member: { id: memberId, name: chosen.name },
                });
              }}
            />
          )}
        </section>
      )}
      {error && <Problem message={error} onRetry={retry} />}
    </>
  );
}

/** Stands for a "from" whose event was deleted, which kept its date. */
const KEPT_DATE = "kept-date";

function Row({
  title,
  name,
  onRemove,
  children,
}: {
  title: string;
  name: string;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5 rounded-lg border p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 font-medium break-words">{title}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove ${name}`}
          className="shrink-0 text-muted-foreground"
          onClick={onRemove}
        >
          <X />
        </Button>
      </div>
      {children}
    </div>
  );
}

/** One grant's note, hidden behind Add note until there is one. */
function NoteField({
  name,
  note,
  onChange,
  commitOnBlur,
}: {
  name: string;
  note: string | null;
  onChange: (note: string | null) => void;
  /** Gives the note when the field is left, and not on each key. */
  commitOnBlur: boolean;
}) {
  const [text, setText] = useState(note ?? "");
  const [opened, setOpened] = useState(note !== null);
  if (!opened) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={`Add a note about ${name}`}
        className="-ml-2 text-xs text-muted-foreground"
        onClick={() => setOpened(true)}
      >
        Add note
      </Button>
    );
  }
  const commit = (next: string) => {
    if ((next.trim() || null) !== note) onChange(next.trim() || null);
  };
  return (
    <Input
      aria-label={`Note about ${name}`}
      placeholder="How they found out..."
      maxLength={KNOWLEDGE_NOTE_MAX}
      value={text}
      autoFocus={note === null}
      onChange={(e) => {
        setText(e.target.value);
        if (!commitOnBlur) commit(e.target.value);
      }}
      onBlur={() => commit(text)}
    />
  );
}
