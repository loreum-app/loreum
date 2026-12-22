"use client";

import { useRef, useState } from "react";
import type {
  CreatedInvite,
  CreateInviteRequest,
  Entity,
  InviteExpiryDays,
  MemberAllowance,
  MemberRole,
  WorldMembersResponse,
  WorldMemberView,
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
import { Switch } from "@loreum/ui/switch";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  INVITE_EXPIRY_DAYS,
  MAX_INVITE_USES,
  roleLabel,
  withArticle,
} from "@/lib/members";

const USE_CHOICES = [1, 3, 5, 10] as const;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/** Player places a new link can still promise, or null for no limit. */
export function freePlayerPlaces(allowance: MemberAllowance): number | null {
  const { used, held, limit } = allowance.players;
  return limit === null ? null : Math.max(0, limit - used - held);
}

/** Author/GM seats not taken by a member, or null for no limit. */
export function freeAuthorSeats(allowance: MemberAllowance): number | null {
  const { used, total } = allowance.authorSeats;
  if (!allowance.includesAuthors) return 0;
  return total === null ? null : Math.max(0, total - used);
}

/**
 * Makes an invite link. Once the Team plan is available the owner can invite
 * Authors/GMs as well as players; the link is shown once, after it is made.
 */
export function InviteDialog({
  open,
  onOpenChange,
  data,
  allowance,
  characters,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: WorldMembersResponse;
  /** The owner's plan limits; only admins invite, and only they get them. */
  allowance: MemberAllowance;
  characters: Entity[];
  onCreated: () => void;
}) {
  const { world, viewer } = data;
  const author = roleLabel(world.kind, "AUTHOR");
  const player = roleLabel(world.kind, "PLAYER");
  const places = freePlayerPlaces(allowance);
  const seats = freeAuthorSeats(allowance);
  const canInviteAuthors =
    viewer.role === "OWNER" && allowance.teamPlanAvailable;

  const [role, setRole] = useState<MemberRole>("PLAYER");
  const [isAdmin, setIsAdmin] = useState(true);
  const [characterId, setCharacterId] = useState("");
  const [label, setLabel] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<InviteExpiryDays>(7);
  const [maxUses, setMaxUses] = useState(1);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const singleUse = role === "AUTHOR" || characterId !== "";
  const useChoices = USE_CHOICES.filter(
    (n) => n <= Math.min(places ?? MAX_INVITE_USES, MAX_INVITE_USES),
  );
  // An Author/GM link holds no seat, so it can be made while every seat is
  // taken; only someone who already has a seat can accept it then.
  const ready =
    role === "PLAYER"
      ? places === null || places > 0
      : allowance.includesAuthors;

  const create = async () => {
    setSubmitting(true);
    setError(null);
    const body: CreateInviteRequest = {
      role,
      expiresInDays,
      label: label.trim() || undefined,
      ...(role === "AUTHOR"
        ? { isAdmin }
        : {
            characterId: characterId || undefined,
            maxUses: singleUse ? 1 : maxUses,
          }),
    };
    try {
      const result = await api<CreatedInvite>(
        `/projects/${world.slug}/members/invites`,
        { method: "POST", body: JSON.stringify(body) },
      );
      setCreated(result);
      onCreated();
    } catch (err) {
      setError(errorMessage(err, "Couldn't make the link."));
    } finally {
      setSubmitting(false);
    }
  };

  const copy = async () => {
    if (!created) return;
    await navigator.clipboard?.writeText(created.url).catch(() => {});
    setCopied(true);
  };

  if (created) {
    const { invite } = created;
    const joinsAs =
      invite.role === "AUTHOR"
        ? `${withArticle(author)}${invite.isAdmin ? " with admin rights" : ""}`
        : `${withArticle(player)}${invite.character ? ` with ${invite.character.name}` : ""}`;
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite link</DialogTitle>
            <DialogDescription>
              Send this link to{" "}
              {invite.label ??
                (invite.maxUses === 1
                  ? "the person you're inviting"
                  : "the people you're inviting")}
              . It works{" "}
              {invite.maxUses === 1 ? "once" : `${invite.maxUses} times`} and
              expires on {formatDate(invite.expiresAt)}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex min-w-0 gap-2">
              <code
                data-testid="invite-link"
                title={created.url}
                className="min-w-0 flex-1 truncate rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs"
              >
                {created.url}
              </code>
              <Button
                variant="outline"
                className="shrink-0"
                onClick={() => void copy()}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Loreum shows this link only once. If you lose it, revoke the
              invite and make a new one.
            </p>
            <p className="text-xs text-muted-foreground">
              They join as {joinsAs}. They need a Loreum account, and they can
              make a free one when they open the link.
            </p>
          </div>
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const choice = (
    value: MemberRole,
    title: string,
    text: string,
    disabled: boolean,
  ) => (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
        role === value && "border-signal bg-signal/5",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <input
        type="radio"
        name="invite-role"
        value={value}
        checked={role === value}
        disabled={disabled}
        onChange={() => setRole(value)}
        className="mt-1 accent-primary"
      />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to {world.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Invite as</legend>
            {choice(
              "PLAYER",
              player,
              `${world.kind === "GAME" ? "Edits only the characters you assign." : "Reads the world."} Free for them.${places === null ? "" : ` ${places} of ${allowance.players.limit} places free.`}`,
              false,
            )}
            {choice(
              "AUTHOR",
              author,
              !allowance.teamPlanAvailable
                ? `Edits the whole world and sees everything hidden from ${player.toLowerCase()}s. Arrives with the Team plan.`
                : canInviteAuthors
                  ? `Edits the whole world and sees everything hidden from ${player.toLowerCase()}s. Uses a paid seat.${seats === null ? "" : allowance.includesAuthors ? ` ${seats} of ${allowance.authorSeats.total} seats free.` : " Needs the Team plan."}`
                  : `Only the owner can invite ${author}s, because each one uses a paid seat.`,
              !canInviteAuthors,
            )}
          </fieldset>

          {role === "PLAYER" && places === 0 && (
            <p className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
              All {allowance.players.limit} places are in use, counting places
              held by unused links. Revoke a link or remove someone to free a
              place.
            </p>
          )}
          {role === "AUTHOR" && !allowance.includesAuthors && (
            <p className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
              {author}s need the Team plan. You can change your plan from your
              account page.
            </p>
          )}
          {role === "AUTHOR" && allowance.includesAuthors && seats === 0 && (
            <p
              data-testid="seat-note"
              className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm"
            >
              All {allowance.authorSeats.total} {author} seats are in use. Only
              someone who is already {withArticle(author)} in another of your
              worlds can accept this link until a seat is free. You can add a
              seat from your account page.
            </p>
          )}

          {ready && (
            <>
              <div className="space-y-2">
                <Label htmlFor="invite-label">Who is this for?</Label>
                <p className="text-xs text-muted-foreground">
                  Optional. Only people who manage the world see it.
                </p>
                <Input
                  id="invite-label"
                  value={label}
                  maxLength={80}
                  placeholder="For example, Sam"
                  onChange={(e) => setLabel(e.target.value)}
                />
              </div>

              {role === "PLAYER" && world.kind === "GAME" && (
                <div className="space-y-2">
                  <Label htmlFor="invite-character">
                    Character{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      (optional)
                    </span>
                  </Label>
                  <Select
                    value={characterId || "later"}
                    onValueChange={(v) =>
                      setCharacterId(v === "later" || !v ? "" : String(v))
                    }
                  >
                    <SelectTrigger id="invite-character" className="w-full">
                      <SelectValue>
                        {(v: string) =>
                          v === "later"
                            ? "Assign later"
                            : (characters.find((c) => c.id === v)?.name ?? "")
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="later">Assign later</SelectItem>
                      {characters.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {role === "AUTHOR" && (
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <Label htmlFor="invite-admin">Admin rights</Label>
                    <p className="text-xs text-muted-foreground">
                      They can invite and manage {player.toLowerCase()}s, assign
                      characters, change the world&apos;s visibility and
                      address, and export it.
                    </p>
                  </div>
                  <Switch
                    id="invite-admin"
                    checked={isAdmin}
                    onCheckedChange={setIsAdmin}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="invite-expiry">Link expires</Label>
                  <Select
                    value={String(expiresInDays)}
                    onValueChange={(v) =>
                      setExpiresInDays(Number(v) as InviteExpiryDays)
                    }
                  >
                    <SelectTrigger id="invite-expiry" className="w-full">
                      <SelectValue>
                        {(v: string) => dayLabel(Number(v))}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {INVITE_EXPIRY_DAYS.map((d) => (
                        <SelectItem key={d} value={String(d)}>
                          {dayLabel(d)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="invite-uses">Uses</Label>
                  <Select
                    value={String(singleUse ? 1 : maxUses)}
                    disabled={singleUse}
                    onValueChange={(v) => setMaxUses(Number(v))}
                  >
                    <SelectTrigger id="invite-uses" className="w-full">
                      <SelectValue>
                        {(v: string) => peopleLabel(Number(v))}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {useChoices.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {peopleLabel(n)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {role === "AUTHOR"
                  ? `${withArticle(author)} link works for one person, because each ${author} uses a seat.`
                  : characterId
                    ? "A link with a character works for one person."
                    : maxUses > 1
                      ? `Each person who joins uses a place. The link holds ${maxUses} places until it is used, expires, or is revoked.`
                      : "The link holds one place until it is used, expires, or is revoked."}
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!ready || submitting} onClick={() => void create()}>
            {submitting ? "Making link..." : "Create link"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Chooses the characters a player plays. A character may have several
 * players, so characters other players have stay selectable.
 */
export function AssignCharactersDialog({
  member,
  data,
  characters,
  onOpenChange,
  onSaved,
}: {
  member: WorldMemberView;
  data: WorldMembersResponse;
  characters: Entity[];
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(() =>
    member.characters.map((c) => c.id),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const first = firstName(member.name);
  const authors = `${roleLabel(data.world.kind, "AUTHOR")}s`;
  const otherPlayers = (characterId: string) =>
    data.members
      .filter(
        (m) =>
          m.id !== member.id && m.characters.some((c) => c.id === characterId),
      )
      .map((m) => firstName(m.name));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api(
        `/projects/${data.world.slug}/members/${member.id}/characters`,
        {
          method: "PUT",
          body: JSON.stringify({ entityIds: selected }),
        },
      );
      onSaved();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't save the characters."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Characters for {first}</DialogTitle>
          <DialogDescription>
            {first} will be able to edit the characters you tick once players
            can open the world. {authors} can still edit them too.
          </DialogDescription>
        </DialogHeader>
        {characters.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This world has no characters yet.
          </p>
        ) : (
          <div className="max-h-80 space-y-1 overflow-y-auto">
            {characters.map((c) => {
              const others = otherPlayers(c.id);
              const id = `assign-${c.id}`;
              return (
                <label
                  key={c.id}
                  htmlFor={id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
                >
                  <Checkbox
                    id={id}
                    checked={selected.includes(c.id)}
                    onCheckedChange={(checked) =>
                      setSelected((prev) =>
                        checked
                          ? [...prev, c.id]
                          : prev.filter((x) => x !== c.id),
                      )
                    }
                  />
                  <span>{c.name}</span>
                  {others.length > 0 && (
                    <span className="ml-auto text-xs text-muted-foreground">
                      Also played by {listNames(others)}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Confirms a change to a member, such as a new role or removal. `onConfirm`
 * makes the change; the dialog stays open and shows the error if it fails.
 */
export function ConfirmMemberDialog({
  title,
  children,
  confirmLabel,
  destructive = false,
  onConfirm,
  onOpenChange,
}: {
  title: string;
  children: React.ReactNode;
  confirmLabel: string | null;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, "Couldn't make the change."));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">{children}</div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {confirmLabel && (
            <Button
              variant={destructive ? "destructive" : "default"}
              disabled={pending}
              onClick={() => void confirm()}
            >
              {confirmLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function firstName(name: string): string {
  return name.split(" ")[0] ?? name;
}

export function listNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

function dayLabel(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
}

function peopleLabel(n: number): string {
  return n === 1 ? "One person" : `${n} people`;
}
