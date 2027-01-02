"use client";

import { useRef, useState } from "react";
import type {
  CreatedInvite,
  CreateInviteRequest,
  EntityListItem,
  InviteExpiryDays,
  MemberAllowance,
  MemberRole,
  PlayerPlaces,
  WorldKind,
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
import type { ShowBilling } from "@/lib/billing";
import {
  clearDraft,
  restoreDraft,
  sameValues,
  useStoredDraft,
} from "@/lib/drafts";
import { cn } from "@/lib/utils";
import {
  INVITE_EXPIRY_DAYS,
  playedAtTable,
  roleLabel,
  withArticle,
} from "@/lib/members";
import { GetTeam, seatsFor } from "./get-team";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/** Player places a new invite can still take, or null for no limit. */
export function freePlayerPlaces(places: PlayerPlaces): number | null {
  const { used, held, limit } = places;
  return limit === null ? null : Math.max(0, limit - used - held);
}

/** Seats of the owner's plan that nobody takes. */
export function freeAuthorSeats(allowance: MemberAllowance): number {
  const { used, total } = allowance.authorSeats;
  return Math.max(0, total - used);
}

/** The plan's seats as the page counts them, with the owner's own. */
export function planSeats(allowance: MemberAllowance) {
  const { used, total } = allowance.authorSeats;
  return { used: used + 1, total: total + 1 };
}

/** What the invite form holds, kept as a draft so it survives a checkout. */
interface InviteForm {
  role: MemberRole;
  isAdmin: boolean;
  email: string;
  characterId: string;
  expiresInDays: InviteExpiryDays;
}

const EMPTY_INVITE: InviteForm = {
  role: "PLAYER",
  isAdmin: true,
  email: "",
  characterId: "",
  expiresInDays: 7,
};

/**
 * Invites one email address. Loreum emails the link when the server sends
 * email to users, and the link is shown to copy after it is made. An owner
 * whose plan has seats can invite Authors/GMs as well as players, and one
 * whose plan has none gets the Team plan from here.
 */
export function InviteDialog({
  open,
  onOpenChange,
  data,
  allowance,
  characters,
  draftKey,
  addSeat,
  onPlanChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: WorldMembersResponse;
  /** The owner's plan; null for an Author/GM with admin rights. */
  allowance: MemberAllowance | null;
  characters: EntityListItem[];
  /** Where this browser keeps an invite that isn't sent yet. */
  draftKey: string;
  /** The button that adds a seat, for an owner who pays for Team. */
  addSeat: React.ReactNode;
  onPlanChange: ShowBilling;
  onCreated: () => void;
}) {
  const { world } = data;
  const author = roleLabel(world.kind, "AUTHOR");
  const player = roleLabel(world.kind, "PLAYER");
  // Only admins invite, and every admin gets the places.
  const playerPlaces = data.playerPlaces!;
  const places = freePlayerPlaces(playerPlaces);
  const seats = allowance ? freeAuthorSeats(allowance) : 0;
  const hasSeats = allowance?.includesAuthors === true;
  const canInviteAuthors = allowance?.teamPlanAvailable === true;
  // Unused invites hold no seat, so they can take the free ones first.
  const waiting = data.invites.filter((i) => i.role === "AUTHOR").length;

  const [form, setForm] = useState<InviteForm>(
    () => restoreDraft(draftKey, EMPTY_INVITE) ?? EMPTY_INVITE,
  );
  useStoredDraft(draftKey, form, !sameValues(form, EMPTY_INVITE));
  const change = (fields: Partial<InviteForm>) =>
    setForm((current) => ({ ...current, ...fields }));
  const { isAdmin, email, expiresInDays } = form;
  const role = canInviteAuthors ? form.role : "PLAYER";
  // A character can be deleted while the draft is kept.
  const characterId = characters.some((c) => c.id === form.characterId)
    ? form.characterId
    : "";
  const close = (next: boolean) => {
    if (!next) clearDraft(draftKey);
    onOpenChange(next);
  };
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // While every seat is taken, the API still accepts the address of someone
  // who has one already, so the form stays open.
  const ready = role === "PLAYER" ? places === null || places > 0 : hasSeats;

  const create = async () => {
    setSubmitting(true);
    setError(null);
    const body: CreateInviteRequest = {
      role,
      email: email.trim(),
      expiresInDays,
      ...(role === "AUTHOR"
        ? { isAdmin }
        : { characterId: characterId || undefined }),
    };
    try {
      const result = await api<CreatedInvite>(
        `/projects/${world.slug}/members/invites`,
        { method: "POST", body: JSON.stringify(body) },
      );
      setCreated(result);
      setForm(EMPTY_INVITE);
      onCreated();
    } catch (err) {
      setError(errorMessage(err, "Couldn't make the invite."));
    } finally {
      setSubmitting(false);
    }
  };

  if (created) {
    return (
      <InviteLinkDialog
        open={open}
        onOpenChange={onOpenChange}
        created={created}
        kind={world.kind}
      />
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
        onChange={() => change({ role: value })}
        className="mt-1 accent-primary"
      />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{text}</span>
      </span>
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite to {world.name}</DialogTitle>
        </DialogHeader>
        <form
          id="invite-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !submitting) void create();
          }}
        >
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Invite as</legend>
            {choice(
              "PLAYER",
              player,
              `${playedAtTable(world.kind) ? "Edits only the characters you assign." : "Reads the world."} Free for them.${places === null ? "" : ` ${places} of ${playerPlaces.limit} places free.`}`,
              false,
            )}
            {choice(
              "AUTHOR",
              author,
              !allowance
                ? `Only the owner can invite ${author}s.`
                : `Edits the whole world and sees everything hidden from ${player.toLowerCase()}s. ${
                    !canInviteAuthors
                      ? "Arrives with the Team plan."
                      : hasSeats
                        ? `Uses a seat. ${seats} of ${planSeats(allowance).total} seats free.`
                        : "Needs the Team plan."
                  }`,
              !canInviteAuthors,
            )}
          </fieldset>

          {role === "PLAYER" && places === 0 && (
            <p className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
              All {playerPlaces.limit} places are in use, including unused
              invites. Revoke an invite or remove someone first.
            </p>
          )}
          {role === "AUTHOR" && allowance && !hasSeats && (
            <GetTeam
              allowance={allowance}
              kind={world.kind}
              minSeats={seatsFor(data, 1)}
              returnTo={`/projects/${encodeURIComponent(world.slug)}/members?invite=1`}
              onChange={onPlanChange}
            />
          )}
          {role === "AUTHOR" && hasSeats && seats > 0 && waiting >= seats && (
            <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
              <p>
                {waiting === 1
                  ? `Another ${author} invite is waiting`
                  : `${waiting} other ${author} invites are waiting`}
                , and you have{" "}
                {seats === 1 ? "1 free seat" : `${seats} free seats`}.
              </p>
              {addSeat}
            </div>
          )}
          {role === "AUTHOR" && hasSeats && (
            // Hidden rather than removed once a seat is free, so the open
            // "Add a seat?" dialog can still say the seats changed.
            <div
              hidden={seats !== 0}
              data-testid="seat-note"
              className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm"
            >
              <p>
                Every seat is taken. You can only invite someone who already has
                one in another of your worlds.
              </p>
              {addSeat}
            </div>
          )}

          {ready && (
            <>
              <div className="space-y-2">
                <Label htmlFor="invite-email">Email</Label>
                <p className="text-xs text-muted-foreground">
                  Only someone who gets mail at this address can accept the
                  invite.
                </p>
                <Input
                  id="invite-email"
                  type="email"
                  required
                  autoComplete="off"
                  maxLength={254}
                  value={email}
                  placeholder="sam@example.com"
                  onChange={(e) => change({ email: e.target.value })}
                />
              </div>

              {role === "PLAYER" && playedAtTable(world.kind) && (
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
                      change({
                        characterId: v === "later" || !v ? "" : String(v),
                      })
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
                    onCheckedChange={(on) => change({ isAdmin: on })}
                  />
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="invite-expiry">Link expires</Label>
                <Select
                  value={String(expiresInDays)}
                  onValueChange={(v) =>
                    change({ expiresInDays: Number(v) as InviteExpiryDays })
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
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="invite-form"
            disabled={!ready || submitting || email.trim() === ""}
          >
            {submitting ? "Inviting..." : "Send invite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * An invite's link, after the invite is made or emailed again. Says whether
 * Loreum emailed it.
 */
export function InviteLinkDialog({
  open = true,
  onOpenChange,
  created,
  kind,
}: {
  open?: boolean;
  onOpenChange: (open: boolean) => void;
  created: CreatedInvite;
  kind: WorldKind;
}) {
  const [copied, setCopied] = useState(false);
  const { invite } = created;
  const address = invite.email ?? "";
  const joinsAs =
    invite.role === "AUTHOR"
      ? `${withArticle(roleLabel(kind, "AUTHOR"))}${invite.isAdmin ? " with admin rights" : ""}`
      : `${withArticle(roleLabel(kind, "PLAYER"))}${invite.character ? ` with ${invite.character.name}` : ""}`;

  const copy = async () => {
    await navigator.clipboard?.writeText(created.url).catch(() => {});
    setCopied(true);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* An address has no spaces, so a long one breaks anywhere. */}
        <DialogHeader className="[overflow-wrap:anywhere]">
          <DialogTitle className="leading-snug">
            {created.emailSent ? `Invite sent to ${address}` : "Invite link"}
          </DialogTitle>
          <DialogDescription>
            {created.emailSent
              ? "If the email doesn't arrive, send them this link yourself."
              : `Copy this link and send it to ${address}.`}{" "}
            It expires on {formatDate(invite.expiresAt)}.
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
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            They&apos;ll join as {joinsAs}, and can make a free account when
            they open the link.
          </p>
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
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
  characters: EntityListItem[];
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
            {first} can edit the characters you tick. {authors} still can too.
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
        <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
          {children}
        </div>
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
