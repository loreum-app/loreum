"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import type {
  ItemType,
  SheetOnWikiSetting,
  WorldMembersResponse,
  WorldMemberView,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Switch } from "@loreum/ui/switch";
import { LoadFailure } from "@/components/load-failure";
import { SignalPanel } from "@/components/signal-panel";
import { api, ApiError } from "@/lib/api";
import { useCustomTypes } from "@/lib/custom-types-context";
import {
  playedAtTable,
  roleLabel,
  setupLabel,
  useWorldAccess,
  WORLD_KINDS,
} from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { formatEraBound, type TimelineConfig } from "@/lib/timeline-dates";
import {
  usePlainProjectSetting,
  type PlainProjectSetting,
} from "@/lib/use-plain-project-setting";
import { startViewingAs } from "@/lib/view-as-actions";
import { firstName } from "./member-dialogs";
import { PlayersPresent } from "./players-present";

const ABILITIES = [
  { key: "comment", label: "Comment" },
  { key: "partyNotes", label: "Party notes" },
  { key: "connectAi", label: "AI apps" },
] as const;

const BUILT_IN_TYPES = [
  { type: "CHARACTER", name: "Characters" },
  { type: "LOCATION", name: "Locations" },
  { type: "ORGANIZATION", name: "Organizations" },
] as const;

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * Everything that decides what a world's players (or readers) see and
 * may do, on one page: the world's type, whose sheets
 * players see, the storyboard, which sheets the public wiki shows, the players' present,
 * secrets and the story cutoff, and each player's switches. Every switch
 * saves at once.
 */
export function WorldSetupPanel() {
  const { project } = useProject();
  const { isAdmin, canAuthor } = useWorldAccess();
  const kind = usePlainProjectSetting("kind");
  const game = playedAtTable(project.kind);
  const player = roleLabel(project.kind, "PLAYER");
  const players = `${player.toLowerCase()}s`;
  const canAdminister = isAdmin && canAuthor;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1>{setupLabel(project.kind)}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          What your {players} can see and do. Changes save as you make them.
        </p>
        {!canAdminister && (
          <p className="mt-2 text-sm text-muted-foreground">
            {project.readOnlySince !== null
              ? "This world is read-only, so only each person's switches at the bottom can change."
              : "Only the owner and members with admin rights can change everything here."}
          </p>
        )}
      </div>

      <SignalPanel label="World type">
        <div className="space-y-2 p-4">
          <Select
            value={project.kind}
            disabled={!canAdminister || kind.saving}
            onValueChange={(v) => {
              const picked = WORLD_KINDS.find((k) => k.value === v);
              if (picked) void kind.save(picked.value);
            }}
          >
            <SelectTrigger aria-label="World type" className="w-auto">
              <SelectValue>
                {(v: string) => {
                  const picked = WORLD_KINDS.find((k) => k.value === v);
                  return picked ? kindOption(picked) : "";
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {WORLD_KINDS.map((k) => (
                <SelectItem key={k.value} value={k.value}>
                  {kindOption(k)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {game
              ? "In a story or a video game, readers see the same sheets as the public wiki, NPCs' included."
              : "In a tabletop game, you also choose whether players see the party's sheets and NPCs' sheets."}
          </p>
          <SaveError message={kind.error} />
        </div>
      </SignalPanel>

      {game && (
        <SignalPanel label="Character sheets players see">
          <div className="divide-y">
            <SettingSwitch
              setting="playersSeePartySheets"
              label="Each other's character sheets"
              hint="Players always see their own. This is for the other characters in the party."
              disabled={!canAdminister}
            />
            <SettingSwitch
              setting="playersSeeNpcSheets"
              label="NPC sheets"
              hint="When this is off, players see an NPC's page and summary but not their stats. When it's on, they see the stats too. To hide an NPC completely until the party meets them, mark them secret on their page."
              disabled={!canAdminister}
            />
          </div>
        </SignalPanel>
      )}

      <SignalPanel label="The story">
        <SettingSwitch
          setting="playersSeeStoryboard"
          label={`${player}s can see the storyboard`}
          hint={`When this is on, ${players} can read your plotlines, works, chapters, and scene summaries, the same as the public wiki shows them. Secrets and anything past the story cutoff stay hidden. They can read a scene's text only if you publish the manuscript, and they never see your notes or drafts.`}
          disabled={!canAdminister}
        />
      </SignalPanel>

      <TypeSheets canChange={canAuthor} players={players} game={game} />
      {game && <PlayersPresent canChange={canAuthor} />}
      <HiddenThings players={players} />
      {/* The API takes these in a read-only world too. */}
      <PlayerSwitches canChange={isAdmin} player={player} />
    </div>
  );
}

/** "Tabletop game: GMs and Players". */
function kindOption({ value, name }: (typeof WORLD_KINDS)[number]): string {
  return `${name}: ${roleLabel(value, "AUTHOR")}s and ${roleLabel(value, "PLAYER")}s`;
}

function SaveError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
  error,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  error: string | null;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-6 px-4 py-3">
      <div className="space-y-0.5">
        <span id={id} className="text-sm font-medium">
          {label}
        </span>
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
        <SaveError message={error} />
      </div>
      <Switch
        className="mt-0.5"
        aria-labelledby={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function SettingSwitch({
  setting,
  disabled,
  ...row
}: {
  setting: Extract<
    PlainProjectSetting,
    "playersSeePartySheets" | "playersSeeNpcSheets" | "playersSeeStoryboard"
  >;
  label: string;
  hint: string;
  disabled: boolean;
}) {
  const { project } = useProject();
  const { save, saving, error } = usePlainProjectSetting(setting);
  return (
    <SwitchRow
      {...row}
      checked={project[setting]}
      disabled={disabled || saving}
      onChange={(on) => void save(on)}
      error={error}
    />
  );
}

/**
 * Each type's "Show the sheet on the public wiki" switch, in one list. In a
 * game, players follow it too for every type but characters.
 */
function TypeSheets({
  canChange,
  players,
  game,
}: {
  canChange: boolean;
  players: string;
  game: boolean;
}) {
  const { project } = useProject();
  const { types, error: typesError, reload, upsert } = useCustomTypes();
  const [builtIn, setBuiltIn] = useState<Record<string, boolean> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(
    null,
  );

  useEffect(() => {
    let current = true;
    Promise.all(
      BUILT_IN_TYPES.map(async ({ type }) => {
        const { showSheetOnWiki } = await api<SheetOnWikiSetting>(
          `/projects/${project.slug}/entity-schemas/${type}/wiki`,
        );
        return [type, showSheetOnWiki] as const;
      }),
    ).then(
      (settings) => {
        if (!current) return;
        setBuiltIn(Object.fromEntries(settings));
        setLoadError(null);
      },
      (err: unknown) => {
        if (current) setLoadError(messageOf(err, "Couldn't load the sheets."));
      },
    );
    return () => {
      current = false;
    };
  }, [project.slug, attempt]);

  const save = async (key: string, request: () => Promise<void>) => {
    setSaving(key);
    setFailed(null);
    try {
      await request();
    } catch (err) {
      setFailed({ key, message: messageOf(err, "Couldn't save the switch.") });
    } finally {
      setSaving(null);
    }
  };
  const body = (on: boolean) => JSON.stringify({ showSheetOnWiki: on });
  const rowState = (key: string) => ({
    disabled: !canChange || saving !== null,
    error: failed?.key === key ? failed.message : null,
  });

  const problem = loadError ?? typesError;
  const published = project.visibility !== "PRIVATE";
  // Sheets hidden from players that they can still read on the wiki.
  const hiddenButOnWiki =
    game && published && builtIn?.CHARACTER
      ? [
          ...(project.playersSeePartySheets ? [] : ["each other's"]),
          ...(project.playersSeeNpcSheets ? [] : ["NPC"]),
        ].join(" and ")
      : "";

  return (
    <SignalPanel
      label={
        game
          ? "Creature, item, and other sheets"
          : "Sheets readers and the public wiki see"
      }
    >
      <p className="border-b px-4 py-3 text-sm text-muted-foreground">
        {game
          ? "Players and the public wiki both follow these switches, so turn off a type such as monsters to keep its stats to the GM."
          : `Your ${players} and the public wiki see the same sheets.`}
        {!published &&
          ` This world is private, so only your ${players} are affected now.`}
      </p>
      {hiddenButOnWiki && (
        <p role="note" className="border-b px-4 py-3 text-sm text-warning">
          Players can still read {hiddenButOnWiki} sheets on this world&apos;s
          public wiki. Turn off Characters below to hide them there too.
        </p>
      )}
      {problem ? (
        <div className="p-4">
          <LoadFailure
            message={problem}
            onRetry={() => {
              reload();
              setAttempt((n) => n + 1);
            }}
          />
        </div>
      ) : !builtIn || !types ? (
        <p className="p-4 text-sm text-muted-foreground">Loading...</p>
      ) : (
        <div className="divide-y">
          {BUILT_IN_TYPES.map(({ type, name }) => (
            <SwitchRow
              key={type}
              label={
                game && type === "CHARACTER"
                  ? "Characters, on the public wiki only"
                  : name
              }
              checked={builtIn[type]!}
              {...rowState(type)}
              onChange={(on) =>
                void save(type, async () => {
                  await api(
                    `/projects/${project.slug}/entity-schemas/${type}/wiki`,
                    { method: "PUT", body: body(on) },
                  );
                  setBuiltIn((now) => ({ ...now, [type]: on }));
                })
              }
            />
          ))}
          {types.map((type) => (
            <SwitchRow
              key={type.id}
              label={type.name}
              checked={type.showSheetOnWiki}
              {...rowState(type.id)}
              onChange={(on) =>
                void save(type.id, async () => {
                  upsert(
                    await api<ItemType>(
                      `/projects/${project.slug}/entity-types/${type.slug}`,
                      { method: "PATCH", body: body(on) },
                    ),
                  );
                })
              }
            />
          ))}
        </div>
      )}
    </SignalPanel>
  );
}

/** How secrets work, and where the story cutoff is now. */
function HiddenThings({ players }: { players: string }) {
  const { project } = useProject();
  const [config, setConfig] = useState<TimelineConfig | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    api<TimelineConfig>(`/projects/${project.slug}/timeline-config`).then(
      (loaded) => current && setConfig(loaded),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [project.slug]);

  const cutoff =
    config?.publicUntilValue != null
      ? formatEraBound(
          config.publicUntilValue,
          config,
          config.publicUntilWritten,
        )
      : (config?.publicUntilWritten ?? config?.publicUntilDate ?? null);

  return (
    <SignalPanel label="Secrets and the story so far">
      <div className="divide-y text-sm">
        <div className="space-y-0.5 px-4 py-3">
          <div className="font-medium">Secrets</div>
          <p className="text-xs text-muted-foreground">
            Edit a character, place, lore article, event, era, or relationship
            and set &ldquo;Who knows this?&rdquo; to Secret. Your {players} and
            the public wiki don&apos;t see it
            {playedAtTable(project.kind)
              ? " unless you say who knows it."
              : "."}
          </p>
        </div>
        <div className="flex items-start justify-between gap-6 px-4 py-3">
          <div className="space-y-0.5">
            <div className="font-medium">Story cutoff</div>
            <p className="text-xs text-muted-foreground">
              {failed
                ? "Couldn't load the story cutoff."
                : !config
                  ? "Loading..."
                  : cutoff
                    ? `Your ${players} and the public wiki see the story up to ${cutoff}.`
                    : `None set, so your ${players} and the public wiki see the whole timeline.`}
            </p>
          </div>
          <Link
            href={`/projects/${project.slug}/timeline`}
            className="shrink-0 text-xs underline underline-offset-4"
          >
            Change in timeline settings
          </Link>
        </div>
      </div>
    </SignalPanel>
  );
}

/** Each player's switches, and a way to check what that player sees. */
function PlayerSwitches({
  canChange,
  player,
}: {
  canChange: boolean;
  player: string;
}) {
  const { project } = useProject();
  const [members, setMembers] = useState<WorldMemberView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const membersPath = `/projects/${project.slug}/members`;

  useEffect(() => {
    let current = true;
    api<WorldMembersResponse>(membersPath).then(
      (data) => {
        if (!current) return;
        setMembers(data.members.filter((m) => m.role === "PLAYER"));
        setLoadError(null);
      },
      (err: unknown) => {
        if (current) setLoadError(messageOf(err, "Couldn't load the members."));
      },
    );
    return () => {
      current = false;
    };
  }, [membersPath, attempt]);

  const setAbility = async (
    member: WorldMemberView,
    ability: keyof WorldMemberView["abilities"],
    on: boolean,
  ) => {
    setError(null);
    try {
      const saved = await api<WorldMemberView>(
        `${membersPath}/${member.id}/abilities`,
        { method: "PATCH", body: JSON.stringify({ [ability]: on }) },
      );
      // Only this switch: a slower answer must not undo another one's.
      setMembers(
        (now) =>
          now?.map((m) =>
            m.id === saved.id
              ? {
                  ...m,
                  abilities: {
                    ...m.abilities,
                    [ability]: saved.abilities[ability],
                  },
                }
              : m,
          ) ?? null,
      );
    } catch (err) {
      setError(
        messageOf(err, `Couldn't change ${firstName(member.name)}'s switches.`),
      );
    }
  };

  return (
    <SignalPanel label={`What each ${player.toLowerCase()} can do`}>
      {loadError ? (
        <div className="p-4">
          <LoadFailure
            message={loadError}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        </div>
      ) : !members ? (
        <p className="p-4 text-sm text-muted-foreground">Loading...</p>
      ) : members.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">
          No {player.toLowerCase()}s have joined yet.{" "}
          <Link href={membersPath} className="underline underline-offset-4">
            Invite them from Members
          </Link>
          .
        </p>
      ) : (
        <>
          <div className="divide-y">
            {members.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium">{m.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {m.characters.length > 0
                      ? m.characters.map((c) => c.name).join(", ")
                      : "No character assigned"}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  {ABILITIES.map((a) => (
                    <div
                      key={a.key}
                      className="flex items-center gap-2 text-xs"
                    >
                      <Switch
                        checked={m.abilities[a.key]}
                        disabled={!canChange}
                        aria-label={`${a.label} for ${m.name}`}
                        onCheckedChange={(on) => void setAbility(m, a.key, on)}
                      />
                      <span aria-hidden>{a.label}</span>
                    </div>
                  ))}
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`View as ${m.name}`}
                    onClick={() => void startViewingAs(project.slug, m.id!)}
                  >
                    View as
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <div className="border-t px-4 py-3 text-xs text-muted-foreground">
            <SaveError message={error} />
            <p className="mb-1">
              AI apps lets a {player.toLowerCase()} connect an assistant such as
              Claude. It sees only what they see.
            </p>
            Assign characters and invite people from{" "}
            <Link href={membersPath} className="underline underline-offset-4">
              Members
            </Link>
            .
          </div>
        </>
      )}
    </SignalPanel>
  );
}
