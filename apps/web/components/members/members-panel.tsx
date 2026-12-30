"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { MoreHorizontal, Plus, SlidersHorizontal } from "lucide-react";
import type {
  CreatedInvite,
  Entity,
  MemberAllowance,
  WorldInviteView,
  WorldKind,
  WorldMemberLimitNotice,
  WorldMembersResponse,
  WorldMemberView,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { Switch } from "@loreum/ui/switch";
import { startViewingAs } from "@/lib/view-as-actions";
import { api, ApiError } from "@/lib/api";
import { useProject } from "@/lib/project-context";
import {
  playedAtTable,
  roleLabel,
  setupLabel,
  withArticle,
} from "@/lib/members";
import { cn } from "@/lib/utils";
import { LoadFailure } from "@/components/load-failure";
import { SignalPanel } from "@/components/signal-panel";
import type { ShowBilling } from "@/lib/billing";
import {
  AddSeatButton,
  SeatControls,
} from "@/components/billing/seat-controls";
import { teamPrice } from "@/lib/plans";
import {
  AssignCharactersDialog,
  ConfirmMemberDialog,
  firstName,
  formatDate,
  freeAuthorSeats,
  InviteDialog,
  InviteLinkDialog,
  listNames,
  planSeats,
} from "./member-dialogs";

type Pending =
  | { kind: "upgrade"; member: WorldMemberView }
  | { kind: "demote"; member: WorldMemberView }
  | { kind: "admin"; member: WorldMemberView; on: boolean }
  | { kind: "remove"; member: WorldMemberView }
  | { kind: "revoke"; invite: WorldInviteView }
  | { kind: "resend"; invite: WorldInviteView };

/**
 * The world's members page: everyone in the world, live invite links, and
 * the plan's seats and places. The owner and Authors/GMs with admin rights
 * manage players; only the owner changes roles and admin rights.
 */
export function MembersPanel({
  startInviting = false,
}: {
  /** Opens the invite form as soon as the members have loaded. */
  startInviting?: boolean;
}) {
  const { project } = useProject();
  const [data, setData] = useState<WorldMembersResponse | null>(null);
  const [characters, setCharacters] = useState<Entity[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(startInviting);
  const [assigning, setAssigning] = useState<WorldMemberView | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [resent, setResent] = useState<CreatedInvite | null>(null);
  const [upgradeAdmin, setUpgradeAdmin] = useState(true);
  const [keepError, setKeepError] = useState<string | null>(null);
  const [seatRefusal, setSeatRefusal] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchMembers(project.slug).then(
        (loaded) => {
          setData(loaded.data);
          setCharacters(loaded.characters);
          setLoadError(null);
        },
        (err: unknown) =>
          setLoadError(
            err instanceof ApiError
              ? err.message
              : "Couldn't load the members.",
          ),
      ),
    [project.slug],
  );

  // project.kind: the role names come from the members response.
  useEffect(() => {
    let current = true;
    fetchMembers(project.slug).then(
      (loaded) => {
        if (!current) return;
        setData(loaded.data);
        setCharacters(loaded.characters);
        setLoadError(null);
      },
      (err: unknown) => {
        if (!current) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load the members.",
        );
      },
    );
    return () => {
      current = false;
    };
  }, [project.slug, project.kind]);

  if (loadError) {
    return <LoadFailure message={loadError} onRetry={() => void load()} />;
  }
  if (!data) {
    return <p className="text-sm text-muted-foreground">Loading...</p>;
  }

  const { world, viewer, members, invites, allowance, limitNotice } = data;
  const hasSeats = allowance?.includesAuthors === true;
  const author = roleLabel(world.kind, "AUTHOR");
  const player = roleLabel(world.kind, "PLAYER");
  const isOwner = viewer.role === "OWNER";
  const owner = members.find((m) => m.role === "OWNER")!;
  const memberUrl = (m: WorldMemberView, suffix = "") =>
    `/projects/${world.slug}/members/${m.id}${suffix}`;

  // A plan with no Author/GM seats can keep none of them active.
  const canKeep = (m: WorldMemberView) =>
    isOwner && !(m.role === "AUTHOR" && limitNotice?.authors?.limit === 0);

  const keep = async (m: WorldMemberView, kept: boolean) => {
    setKeepError(null);
    try {
      setData(
        await api<WorldMembersResponse>(memberUrl(m, "/kept"), {
          method: "PUT",
          body: JSON.stringify({ kept }),
        }),
      );
    } catch (err) {
      setKeepError(
        err instanceof ApiError ? err.message : "Couldn't save your choice.",
      );
    }
  };

  const menuFor = (m: WorldMemberView) => {
    const manages =
      viewer.isAdmin &&
      m.role !== "OWNER" &&
      m.userId !== viewer.userId &&
      (m.role === "PLAYER" || isOwner);
    // Any author may preview the world as one of its players.
    const viewAsId =
      viewer.role !== "PLAYER" && m.role === "PLAYER" ? m.id : null;
    if (!manages && viewAsId === null) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${m.name}`}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {m.overLimit && canKeep(m) && (
            <>
              <DropdownMenuItem
                onClick={() => void keep(m, !m.overLimit!.kept)}
              >
                {m.overLimit.kept ? "Stop keeping active" : "Keep active"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {viewAsId !== null && (
            <DropdownMenuItem
              onClick={() => void startViewingAs(world.slug, viewAsId)}
            >
              View as {m.name}
            </DropdownMenuItem>
          )}
          {manages && (
            <>
              {viewAsId !== null && <DropdownMenuSeparator />}
              {m.role === "PLAYER" && (
                <DropdownMenuItem onClick={() => setAssigning(m)}>
                  Assign characters
                </DropdownMenuItem>
              )}
              {m.role === "PLAYER" &&
                isOwner &&
                (allowance?.teamPlanAvailable === false ? (
                  <DropdownMenuItem disabled className="flex-col items-start">
                    <span>Make {author}</span>
                    <span className="text-xs text-muted-foreground">
                      Arrives with the Team plan
                    </span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    onClick={() => {
                      setUpgradeAdmin(true);
                      setPending({ kind: "upgrade", member: m });
                    }}
                  >
                    Make {author}
                  </DropdownMenuItem>
                ))}
              {m.role === "AUTHOR" && (
                <DropdownMenuItem
                  onClick={() =>
                    setPending({ kind: "admin", member: m, on: !m.isAdmin })
                  }
                >
                  {m.isAdmin ? "Turn admin rights off" : "Turn admin rights on"}
                </DropdownMenuItem>
              )}
              {m.role === "AUTHOR" && (
                <DropdownMenuItem
                  onClick={() => setPending({ kind: "demote", member: m })}
                >
                  Make {player}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setPending({ kind: "remove", member: m })}
              >
                Remove from world
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const inviteMenu = (invite: WorldInviteView) =>
    viewer.isAdmin && (invite.role === "PLAYER" || isOwner) ? (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Actions for ${inviteName(invite)}`}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {invite.email && (
            <>
              <DropdownMenuItem
                onClick={() => setPending({ kind: "resend", invite })}
              >
                Resend invite
              </DropdownMenuItem>
              {invite.url && <CopyLinkItem url={invite.url} />}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            variant="destructive"
            onClick={() => setPending({ kind: "revoke", invite })}
          >
            Revoke invite
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  /** A player's switches in words; they are changed on the setup page. */
  const playerRights = (m: WorldMemberView) => (
    <span className="text-xs">
      {(
        [
          ["Comment", m.abilities.comment],
          ["Party notes", m.abilities.partyNotes],
          ["AI apps", m.abilities.connectAi],
        ] as const
      )
        .map(([label, on]) => `${label} ${on ? "on" : "off"}`)
        .join(" · ")}
    </span>
  );

  const adminCell = (m: WorldMemberView) => {
    if (m.role === "OWNER") {
      return <span className="text-xs text-muted-foreground">Owner</span>;
    }
    if (m.role !== "AUTHOR") return playerRights(m);
    if (!isOwner) {
      return (
        <span className="text-xs">Admin rights {m.isAdmin ? "on" : "off"}</span>
      );
    }
    return (
      <div className="flex items-center gap-2 text-xs">
        <Switch
          checked={m.isAdmin}
          aria-label={`Admin rights for ${m.name}`}
          onCheckedChange={(on) => setPending({ kind: "admin", member: m, on })}
        />
        <span aria-hidden>Admin rights</span>
      </div>
    );
  };

  const charactersCell = (m: WorldMemberView) => (
    <>
      {m.characters.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1">
          {m.characters.map((c) => (
            <span
              key={c.id}
              className="rounded-md bg-muted px-2 py-0.5 text-xs"
            >
              {c.name}
            </span>
          ))}
        </div>
      )}
      {m.role !== "PLAYER" ? (
        <span className="text-xs text-muted-foreground">
          Edits the whole world
        </span>
      ) : (
        m.characters.length === 0 && (
          <span className="text-xs text-muted-foreground">None assigned</span>
        )
      )}
    </>
  );

  const adminNames = listNames(
    members.filter((m) => m.isAdmin).map((m) => firstName(m.name)),
  );
  const rows = members.length + invites.length;

  const change = async (path: string, init: RequestInit) => {
    await api(path, init);
    await load();
  };

  const showSeats: ShowBilling = async (billing, refusal) => {
    await load();
    // Without Team the page has no seat controls left to say it.
    const onTeam = billing.subscription?.plan === "TEAM";
    setSeatRefusal(refusal !== undefined && !onTeam ? refusal : null);
  };

  // Only the owner of a plan bought through Stripe changes its seats.
  const paidSeats =
    allowance && hasSeats && isOwner && allowance.billingInterval
      ? {
          ...planSeats(allowance),
          interval: allowance.billingInterval,
          onChange: showSeats,
        }
      : null;

  return (
    <div className={cn("max-w-5xl space-y-5", hasSeats && "2xl:max-w-7xl")}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="eyebrow text-muted-foreground">
            {world.name} · Settings
          </div>
          <h1 className="mt-1">Members</h1>
          {allowance && <UsageLine allowance={allowance} kind={world.kind} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {viewer.role !== "PLAYER" && (
            <Link
              href={`/projects/${world.slug}/setup`}
              className={buttonVariants({ variant: "outline" })}
            >
              <SlidersHorizontal className="size-4" />
              {setupLabel(world.kind)}
            </Link>
          )}
          {viewer.isAdmin && (
            <Button onClick={() => setInviteOpen(true)}>
              <Plus className="size-4" />
              Invite
            </Button>
          )}
        </div>
      </div>

      {limitNotice && (
        <LimitNoticeBanner
          notice={limitNotice}
          kind={world.kind}
          chooser={isOwner ? null : firstName(owner.name)}
        />
      )}
      {seatRefusal && (
        <p role="alert" className="text-sm text-destructive">
          {seatRefusal}
        </p>
      )}
      {keepError && (
        <p role="alert" className="text-sm text-destructive">
          {keepError}
        </p>
      )}

      {!viewer.isAdmin && (
        <div className="rounded-lg border border-l-2 border-l-signal bg-signal/5 px-4 py-2.5 text-sm">
          {adminNames} can invite people and change roles. Ask one of them if
          something here needs to change.
        </div>
      )}

      <div
        className={cn(
          "space-y-5",
          hasSeats &&
            "2xl:grid 2xl:grid-cols-[minmax(0,1fr)_19rem] 2xl:items-start 2xl:gap-5 2xl:space-y-0",
        )}
      >
        <SignalPanel
          label="People in this world"
          meta={rows === 1 ? "1 member" : `${rows} members`}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-normal">Member</th>
                  <th className="px-4 py-2.5 font-normal">Role</th>
                  <th className="px-4 py-2.5 font-normal">Characters</th>
                  <th className="px-4 py-2.5 font-normal">Rights</th>
                  <th className="px-4 py-2.5 font-normal">Status</th>
                  <th className="w-12 px-2 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.userId} className="border-b last:border-b-0">
                    <td className="px-4 py-3">
                      <Person
                        name={m.name}
                        detail={m.email ?? `@${m.username}`}
                        you={m.userId === viewer.userId}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <RoleBadge kind={world.kind} member={m} />
                    </td>
                    <td className="px-4 py-3">{charactersCell(m)}</td>
                    <td className="px-4 py-3">{adminCell(m)}</td>
                    <td className="px-4 py-3">
                      <Status readOnly={m.status === "READ_ONLY"} />
                      {limitNotice && m.overLimit && (
                        <LimitFate
                          member={m}
                          notice={limitNotice}
                          kept={m.overLimit.kept}
                          staysActive={m.overLimit.staysActive}
                          chooser={isOwner ? null : firstName(owner.name)}
                        />
                      )}
                    </td>
                    <td className="px-2 py-3">{menuFor(m)}</td>
                  </tr>
                ))}
                {invites.map((invite) => (
                  <tr key={invite.id} className="border-b last:border-b-0">
                    <td className="px-4 py-3">
                      <Person
                        name={inviteName(invite)}
                        detail={`Invited by ${invite.createdBy}`}
                        pending
                      />
                      {invite.sendFailed && (
                        <div className="mt-1 text-xs text-destructive">
                          The email couldn&apos;t be sent yet. You can copy the
                          link from the actions menu.
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full border px-2.5 py-0.5 text-xs">
                        {roleLabel(world.kind, invite.role)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {invite.character ? (
                        <span className="rounded-md bg-muted px-2 py-0.5 text-xs">
                          {invite.character.name}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {invite.role === "PLAYER"
                            ? "Assigned after joining"
                            : "Edits the whole world"}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs">
                        {invite.role === "AUTHOR"
                          ? invite.isAdmin
                            ? "On"
                            : "Off"
                          : "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-warning">
                        <i
                          aria-hidden
                          className="size-[7px] rounded-full border border-warning"
                        />
                        Invited
                      </span>
                      <div className="text-xs text-muted-foreground">
                        Link expires {formatDate(invite.expiresAt)}
                      </div>
                    </td>
                    <td className="px-2 py-3">{inviteMenu(invite)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SignalPanel>
        {allowance && hasSeats && (
          <TeamPlanPanel
            allowance={allowance}
            kind={world.kind}
            ownerName={isOwner ? null : firstName(owner.name)}
            uncounted={
              members.filter((m) => m.role === "AUTHOR" && m.usesSeat === false)
                .length
            }
          >
            {paidSeats && <SeatControls {...paidSeats} />}
          </TeamPlanPanel>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {author}s can edit everything in the world.{" "}
        {playedAtTable(world.kind)
          ? `${player}s will edit only the characters assigned to them.`
          : `${player}s will read the world and comment.`}{" "}
        {isOwner
          ? "Only you can change roles, change the plan, or delete the world."
          : `Only ${firstName(owner.name)}, the owner, can change roles, change the plan, or delete the world.`}
      </p>

      {inviteOpen && allowance && (
        <InviteDialog
          open
          onOpenChange={setInviteOpen}
          data={data}
          allowance={allowance}
          characters={characters}
          addSeat={paidSeats && <AddSeatButton {...paidSeats} />}
          onCreated={() => void load()}
        />
      )}
      {assigning && (
        <AssignCharactersDialog
          key={assigning.id}
          member={assigning}
          data={data}
          characters={characters}
          onOpenChange={(open) => !open && setAssigning(null)}
          onSaved={() => void load()}
        />
      )}
      {pending && allowance && (
        <PendingChange
          pending={pending}
          data={data}
          allowance={allowance}
          upgradeAdmin={upgradeAdmin}
          setUpgradeAdmin={setUpgradeAdmin}
          onClose={() => setPending(null)}
          change={change}
          memberUrl={memberUrl}
          onResend={async (invite) => {
            setResent(
              await api<CreatedInvite>(
                `/projects/${world.slug}/members/invites/${invite.id}/resend`,
                { method: "POST" },
              ),
            );
            await load();
          }}
        />
      )}
      {resent && (
        <InviteLinkDialog
          created={resent}
          kind={world.kind}
          onOpenChange={(open) => !open && setResent(null)}
        />
      )}
    </div>
  );
}

/** Copies an invite's link and says so in the menu, which stays open. */
function CopyLinkItem({ url }: { url: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  };
  return (
    <DropdownMenuItem closeOnClick={false} onClick={() => void copy()}>
      {result === "copied"
        ? "Link copied"
        : result === "failed"
          ? "Couldn't copy the link"
          : "Copy link"}
    </DropdownMenuItem>
  );
}

function PendingChange({
  pending,
  data,
  allowance,
  upgradeAdmin,
  setUpgradeAdmin,
  onClose,
  change,
  memberUrl,
  onResend,
}: {
  pending: Pending;
  data: WorldMembersResponse;
  allowance: MemberAllowance;
  upgradeAdmin: boolean;
  setUpgradeAdmin: (on: boolean) => void;
  onClose: () => void;
  change: (path: string, init: RequestInit) => Promise<void>;
  memberUrl: (m: WorldMemberView, suffix?: string) => string;
  onResend: (invite: WorldInviteView) => Promise<void>;
}) {
  const { world } = data;
  const author = roleLabel(world.kind, "AUTHOR");
  const player = roleLabel(world.kind, "PLAYER");
  const close = (open: boolean) => !open && onClose();
  const patch = (m: WorldMemberView, body: object) =>
    change(memberUrl(m), { method: "PATCH", body: JSON.stringify(body) });

  if (pending.kind === "revoke") {
    const { invite } = pending;
    return (
      <ConfirmMemberDialog
        title="Revoke invite"
        confirmLabel="Revoke invite"
        destructive
        onOpenChange={close}
        onConfirm={() =>
          change(`/projects/${world.slug}/members/invites/${invite.id}`, {
            method: "DELETE",
          })
        }
      >
        <p>
          The invite{invite.email ? ` for ${invite.email}` : ""} stops working
          now, and the place it holds becomes free.
        </p>
      </ConfirmMemberDialog>
    );
  }
  if (pending.kind === "resend") {
    const { invite } = pending;
    return (
      <ConfirmMemberDialog
        title="Resend invite"
        confirmLabel="Resend invite"
        onOpenChange={close}
        onConfirm={() => onResend(invite)}
      >
        <p>Loreum emails the invite link to {invite.email} again.</p>
      </ConfirmMemberDialog>
    );
  }

  const m = pending.member;
  const n = firstName(m.name);
  const freesSeat =
    m.role === "AUTHOR" && m.usesSeat === true && allowance.includesAuthors;
  const noAuthorAgain = `${n} can't be made ${withArticle(author)} again until the Team plan arrives.`;
  if (pending.kind === "remove") {
    const chars = m.characters.map((c) => c.name);
    return (
      <ConfirmMemberDialog
        title={`Remove ${m.name}`}
        confirmLabel={`Remove ${n}`}
        destructive
        onOpenChange={close}
        onConfirm={() => change(memberUrl(m), { method: "DELETE" })}
      >
        <p>
          {n} loses access to {world.name}.
          {chars.length > 0 &&
            ` ${listNames(chars)} ${chars.length === 1 ? "stays" : "stay"} in the world with no ${player.toLowerCase()}.`}
          {freesSeat &&
            ` Their seat becomes free, unless they use it in another of your worlds.${allowance.planSource === "paid" ? " It stays on your bill until you remove the seat." : ""}`}{" "}
          Their past changes stay in the world&apos;s history.
          {m.role === "AUTHOR" && !allowance.teamPlanAvailable && (
            <> {noAuthorAgain}</>
          )}
        </p>
      </ConfirmMemberDialog>
    );
  }
  if (pending.kind === "admin") {
    return (
      <ConfirmMemberDialog
        title={
          pending.on
            ? `Give ${m.name} admin rights`
            : `Take admin rights from ${m.name}`
        }
        confirmLabel={pending.on ? "Give admin rights" : "Take admin rights"}
        onOpenChange={close}
        onConfirm={() => patch(m, { isAdmin: pending.on })}
      >
        <p>
          {pending.on
            ? `${n} will be able to invite and remove ${player.toLowerCase()}s, assign characters, change the world's visibility and address, and export it. Billing, roles, and deleting the world stay with you.`
            : `${n} keeps editing the whole world but can no longer manage ${player.toLowerCase()}s or change the world's visibility and address.`}
        </p>
      </ConfirmMemberDialog>
    );
  }
  if (pending.kind === "upgrade") {
    const seats = freeAuthorSeats(allowance);
    if (!allowance.includesAuthors) {
      return (
        <ConfirmMemberDialog
          title={`Make ${n} ${withArticle(author)}`}
          confirmLabel={null}
          onOpenChange={close}
          onConfirm={async () => {}}
        >
          <p className="rounded-lg border border-warning/40 bg-warning/5 p-3">
            {allowance.teamPlanAvailable
              ? `${author}s need the Team plan, where each ${author} uses one seat. You can change your plan from your account page.`
              : `Other ${author}s arrive with the Team plan.`}
          </p>
        </ConfirmMemberDialog>
      );
    }
    const chars = m.characters.map((c) => c.name);
    return (
      <ConfirmMemberDialog
        title={`Make ${n} ${withArticle(author)}`}
        confirmLabel={`Make ${n} ${withArticle(author)}`}
        onOpenChange={close}
        onConfirm={() => patch(m, { role: "AUTHOR", isAdmin: upgradeAdmin })}
      >
        <ul className="list-disc space-y-1 pl-5">
          <li>
            {n} can edit everything in {world.name}, including other{" "}
            {player.toLowerCase()}s&apos; characters.
          </li>
          <li>
            {n} can see everything hidden from {player.toLowerCase()}s.
          </li>
          {chars.length > 0 && (
            <li>
              {listNames(chars)} {chars.length === 1 ? "stays" : "stay"}{" "}
              assigned to {n}.
            </li>
          )}
          {seats > 0 ? (
            <li>
              This uses 1 of your {planSeats(allowance).total} seats, unless {n}{" "}
              already uses one in another of your worlds.
            </li>
          ) : (
            <li>
              Every seat is taken, so this works only if {n} already uses one in
              another of your worlds.
              {allowance.billingInterval &&
                " You can add a seat under Team plan on this page."}
            </li>
          )}
        </ul>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-medium">Admin rights</p>
            <p className="text-xs text-muted-foreground">
              Invite and manage {player.toLowerCase()}s, change the world&apos;s
              visibility and address, and export it.
            </p>
          </div>
          <Switch
            checked={upgradeAdmin}
            aria-label="Admin rights"
            onCheckedChange={setUpgradeAdmin}
          />
        </div>
      </ConfirmMemberDialog>
    );
  }
  const placeFree =
    allowance.players.limit === null ||
    allowance.players.used + allowance.players.held < allowance.players.limit;
  return (
    <ConfirmMemberDialog
      title={`Make ${m.name} ${withArticle(player)}`}
      confirmLabel={placeFree ? `Make ${n} ${withArticle(player)}` : null}
      onOpenChange={close}
      onConfirm={() => patch(m, { role: "PLAYER" })}
    >
      {placeFree ? (
        <ul className="list-disc space-y-1 pl-5">
          <li>{n} can no longer edit the world.</li>
          <li>
            {n} no longer sees what is hidden from {player.toLowerCase()}s.
          </li>
          <li>
            {freesSeat
              ? "Their seat becomes free, unless they use it in another of your worlds, and they"
              : "They"}{" "}
            use one {player.toLowerCase()} place.
          </li>
          {!allowance.teamPlanAvailable && <li>{noAuthorAgain}</li>}
        </ul>
      ) : (
        <p className="rounded-lg border border-warning/40 bg-warning/5 p-3">
          All {allowance.players.limit} {player.toLowerCase()} places are in
          use, counting places held by unused invite links, so {n} can&apos;t
          become {withArticle(player.toLowerCase())} until one is free.
        </p>
      )}
    </ConfirmMemberDialog>
  );
}

/**
 * The owner's notice that their plan no longer covers everyone here: what
 * is over, when the members past it become read-only, and how to choose.
 */
function LimitNoticeBanner({
  notice,
  kind,
  chooser,
}: {
  notice: WorldMemberLimitNotice;
  kind: WorldKind;
  /** The owner's name when someone else is looking; only the owner chooses. */
  chooser: string | null;
}) {
  const author = roleLabel(kind, "AUTHOR");
  const player = roleLabel(kind, "PLAYER");
  const date = formatLongDate(notice.readOnlyAfter);
  // The owner reads "your plan"; an admin reads whose plan it is.
  const plan = chooser ? `${chooser}'s plan` : "your plan";
  const Plan = chooser ? plan : "Your plan";
  const worlds = chooser ? `${chooser}'s worlds` : "your worlds";
  const choose = chooser
    ? `${chooser} chooses who stays from this page`
    : "Use Keep active to choose who stays";
  const counts: string[] = [];
  if (notice.authors) {
    counts.push(
      notice.authors.limit === 0
        ? `${Plan} doesn't include ${author}s, and ${worlds} have ${notice.authors.count}.`
        : `${Plan} has ${notice.authors.limit === 1 ? "1 seat" : `${notice.authors.limit} seats`} for ${author}s, and ${worlds} have ${notice.authors.count}.`,
    );
  }
  if (notice.players) {
    counts.push(
      `This world has ${notice.players.count} ${player.toLowerCase()}s, and ${plan} allows ${notice.players.limit}.`,
    );
  }
  return (
    <div
      role="status"
      className="space-y-1.5 rounded-lg border border-warning/40 border-l-2 border-l-warning bg-warning/5 px-4 py-3 text-sm"
    >
      <p className="font-medium">
        {notice.passed
          ? `Some members are read-only because of ${plan}`
          : `${Plan} doesn't cover everyone here after ${date}`}
      </p>
      <p>{counts.join(" ")}</p>
      <p className="text-muted-foreground">
        {notice.passed
          ? `Since ${date}, the members past ${plan}'s limits can read the world but can't change it. ${choose}; adding seats or changing the plan makes everyone active again.`
          : `On ${date}, the members marked below become read-only: they can still read the world but can't change it. ${choose}; otherwise the people who joined most recently become read-only first. Nothing is deleted.`}
        {!chooser && (
          <>
            {" "}
            <Link
              href="/account#plan"
              className="text-foreground underline underline-offset-2"
            >
              Change your plan
            </Link>
          </>
        )}
      </p>
    </div>
  );
}

/** Under a member's status while the notice is open: what happens to them. */
function LimitFate({
  member,
  notice,
  kept,
  staysActive,
  chooser,
}: {
  member: WorldMemberView;
  notice: WorldMemberLimitNotice;
  kept: boolean;
  staysActive: boolean;
  /** The owner's name when someone else is looking. */
  chooser: string | null;
}) {
  let text: string;
  if (staysActive) {
    text = kept ? `Kept active by ${chooser ?? "you"}` : "Stays active";
  } else if (notice.passed || member.status === "READ_ONLY") {
    text = "Past the plan's limit";
  } else {
    text = `Read-only from ${formatDate(notice.readOnlyAfter)}`;
  }
  return (
    <div
      className={cn(
        "mt-0.5 text-xs",
        staysActive ? "text-muted-foreground" : "text-warning",
      )}
    >
      {text}
    </div>
  );
}

function formatLongDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** The seats of the owner's Team plan, and what fills them. */
function TeamPlanPanel({
  allowance,
  kind,
  ownerName,
  uncounted,
  children,
}: {
  allowance: MemberAllowance;
  kind: WorldKind;
  /** The owner's name when someone else is looking. */
  ownerName: string | null;
  /** Authors/GMs here who joined before Authors/GMs needed a seat. */
  uncounted: number;
  /** The buttons that change the seats, for an owner who pays for them. */
  children: React.ReactNode;
}) {
  const author = roleLabel(kind, "AUTHOR");
  const player = roleLabel(kind, "PLAYER");
  const { used, total } = planSeats(allowance);
  return (
    <SignalPanel label="Team plan">
      <div className="space-y-3 p-5 text-sm">
        <div>
          <p>
            <b className="font-semibold tabular-nums">
              {used} of {total}
            </b>{" "}
            seats used
          </p>
          <Meter used={used} total={total} />
        </div>
        {allowance.planSource === "complimentary" && (
          <p>This plan is complimentary.</p>
        )}
        <p className="text-muted-foreground">
          {ownerName
            ? `${ownerName} is one seat, and so is each ${author} in any of ${ownerName}'s worlds.`
            : `You are one seat, and so is each ${author} in any of your worlds.`}{" "}
          {allowance.billingInterval &&
            `A seat is ${teamPrice(1, allowance.billingInterval)}, plus tax. `}
          {player}s are free.
        </p>
        {uncounted > 0 && (
          <p className="text-muted-foreground">
            {uncounted === 1
              ? `1 ${author} here joined before seats were counted and doesn't use one.`
              : `${uncounted} ${author}s here joined before seats were counted and don't use one.`}
          </p>
        )}
        {children}
      </div>
    </SignalPanel>
  );
}

function UsageLine({
  allowance,
  kind,
}: {
  allowance: MemberAllowance;
  kind: WorldKind;
}) {
  const author = roleLabel(kind, "AUTHOR");
  const player = roleLabel(kind, "PLAYER").toLowerCase();
  const { players } = allowance;
  return (
    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {!allowance.includesAuthors && (
        <span className="text-muted-foreground">
          {allowance.teamPlanAvailable
            ? `${author}s need the Team plan`
            : `Other ${author}s arrive with the Team plan`}
        </span>
      )}
      {players.limit === null ? (
        <span>
          <b className="font-semibold tabular-nums">{players.used}</b>{" "}
          {players.used === 1 ? player : `${player}s`}
        </span>
      ) : (
        <span className="inline-flex flex-col">
          <span>
            <b className="font-semibold tabular-nums">
              {players.used + players.held} of {players.limit}
            </b>{" "}
            {player} places
          </span>
          <Meter used={players.used + players.held} total={players.limit} />
        </span>
      )}
      <span className="text-muted-foreground">
        {allowance.billingEnabled
          ? `${planName(allowance.plan)} plan`
          : allowance.includesAuthors
            ? `No ${player} limit during early access`
            : "No member limits during early access"}
      </span>
    </div>
  );
}

function Meter({ used, total }: { used: number; total: number }) {
  if (total > 24) return null;
  return (
    <span aria-hidden className="mt-1 flex gap-[3px]">
      {Array.from({ length: total }, (_, i) => (
        <i
          key={i}
          className={cn(
            "h-1 w-2.5 rounded-sm",
            i < used ? "bg-signal" : "bg-input-fill",
          )}
        />
      ))}
    </span>
  );
}

function Person({
  name,
  detail,
  you = false,
  pending = false,
}: {
  name: string;
  detail: string;
  you?: boolean;
  pending?: boolean;
}) {
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("");
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden
        className={cn(
          "grid size-[30px] shrink-0 place-items-center rounded-full text-xs font-semibold",
          pending
            ? "border border-dashed border-input text-muted-foreground"
            : "bg-accent",
        )}
      >
        {pending ? name[0] : initials}
      </span>
      <div className="min-w-0">
        <div className="font-medium">
          {name}
          {you && (
            <span className="eyebrow ml-1.5 text-[10px] text-muted-foreground">
              You
            </span>
          )}
        </div>
        <div className="truncate font-mono text-[11.5px] text-muted-foreground">
          {detail}
        </div>
      </div>
    </div>
  );
}

function RoleBadge({
  kind,
  member,
}: {
  kind: WorldKind;
  member: WorldMemberView;
}) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs",
        member.role === "OWNER" && "border-signal/50 text-signal",
      )}
    >
      {roleLabel(kind, member.role)}
    </span>
  );
}

function Status({ readOnly }: { readOnly: boolean }) {
  return readOnly ? (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <i aria-hidden className="size-[7px] rounded-full bg-muted-foreground" />
      Read-only
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5">
      <i
        aria-hidden
        className="size-[7px] rounded-full bg-[oklch(0.74_0.12_150)]"
      />
      Active
    </span>
  );
}

function inviteName(invite: WorldInviteView): string {
  return invite.email ?? "Old invite link";
}

function planName(plan: MemberAllowance["plan"]): string {
  return plan === "FREE" ? "Free" : plan === "PRO" ? "Pro" : "Team";
}

/** The members list, and the world's characters when the viewer assigns them. */
async function fetchMembers(
  slug: string,
): Promise<{ data: WorldMembersResponse; characters: Entity[] }> {
  const data = await api<WorldMembersResponse>(`/projects/${slug}/members`);
  const characters = data.viewer.isAdmin
    ? await api<Entity[]>(`/projects/${slug}/entities?type=CHARACTER`)
    : [];
  return { data, characters };
}
