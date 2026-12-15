"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  AdminAccount,
  AdminAccountPlan,
  AdminActionRecord,
  AdminComplimentaryPlan,
  AdminComplimentaryPlanListing,
  GrantComplimentaryPlanRequest,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { formatBillingDate, planName } from "@/lib/billing";
import { SignalPanel } from "@/components/signal-panel";

const NOTE_MAX = 500;

function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/** "Pro", or "Team, 3 seats". */
function planLabel(plan: Pick<AdminComplimentaryPlan, "plan" | "seats">) {
  return plan.plan === "TEAM"
    ? `Team, ${plan.seats} ${plan.seats === 1 ? "seat" : "seats"}`
    : planName(plan.plan);
}

function endsLabel(endsAt: string | null) {
  return endsAt ? `Until ${formatBillingDate(endsAt)}` : "No end date";
}

/** The account's plan and where it comes from, as one line. */
function accountPlanLine(detail: AdminAccountPlan): string {
  const { account, complimentary } = detail;
  if (account.planSource === "complimentary" && complimentary) {
    const ends = complimentary.endsAt
      ? `until ${formatBillingDate(complimentary.endsAt)}`
      : "no end date";
    return `${planLabel(complimentary)} (complimentary, ${ends})`;
  }
  if (account.planSource === "paid") return `${planName(account.plan)} (paid)`;
  return "Free";
}

/**
 * Complimentary plans on the admin dashboard: every active one, a search for
 * an account by username or email, and the chosen account's plan with the
 * form to grant, change, or end its complimentary plan.
 */
export function ComplimentaryPlansPanel() {
  const [active, setActive] = useState<AdminComplimentaryPlanListing[] | null>(
    null,
  );
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminAccountPlan | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const loadActive = useCallback(() => {
    api<AdminComplimentaryPlanListing[]>("/admin/complimentary-plans")
      .then((plans) => {
        setActive(plans);
        setListError(null);
      })
      .catch((err: unknown) =>
        setListError(errorText(err, "Couldn't load complimentary plans.")),
      );
  }, []);

  useEffect(loadActive, [loadActive]);

  const open = async (userId: string) => {
    setOpenError(null);
    try {
      setSelected(
        await api<AdminAccountPlan>(
          `/admin/accounts/${encodeURIComponent(userId)}/plan`,
        ),
      );
    } catch (err) {
      setOpenError(errorText(err, "Couldn't load the account."));
    }
  };

  const changed = (detail: AdminAccountPlan) => {
    setSelected(detail);
    loadActive();
  };

  return (
    <div className="space-y-6">
      <SignalPanel
        label="Complimentary plans"
        meta={active ? `${active.length} active` : undefined}
      >
        {listError ? (
          <p role="alert" className="p-6 text-sm text-destructive">
            {listError}
          </p>
        ) : active === null ? (
          <p className="p-6 text-sm text-muted-foreground">Loading...</p>
        ) : active.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">
            No account has a complimentary plan.
          </p>
        ) : (
          <table
            aria-label="Active complimentary plans"
            className="w-full text-left text-sm"
          >
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-6 py-2.5 font-normal">
                  Account
                </th>
                <th scope="col" className="px-6 py-2.5 font-normal">
                  Plan
                </th>
                <th scope="col" className="px-6 py-2.5 font-normal">
                  Ends
                </th>
                <th scope="col" className="px-6 py-2.5 font-normal">
                  Note
                </th>
                <th scope="col" className="px-6 py-2.5 font-normal">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {active.map((plan) => (
                <tr key={plan.id}>
                  <td className="px-6 py-3">
                    <span className="font-medium">{plan.account.username}</span>
                    <span className="block text-xs text-muted-foreground">
                      {plan.account.email}
                    </span>
                  </td>
                  <td className="px-6 py-3">
                    {planLabel(plan)}
                    {plan.alsoPaying && (
                      <span className="block text-xs text-destructive">
                        Also paying in Stripe
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-3">{endsLabel(plan.endsAt)}</td>
                  <td className="max-w-xs px-6 py-3 text-muted-foreground">
                    {plan.note}
                  </td>
                  <td className="px-6 py-3 text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void open(plan.account.id)}
                    >
                      Open
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </SignalPanel>

      <AccountSearch onOpen={(userId) => void open(userId)} />
      {openError && (
        <p role="alert" className="text-sm text-destructive">
          {openError}
        </p>
      )}
      {selected && (
        <AccountPlanPanel
          key={`${selected.account.id}:${selected.complimentary?.id ?? "none"}`}
          detail={selected}
          onChange={changed}
        />
      )}
    </div>
  );
}

function AccountSearch({ onOpen }: { onOpen: (userId: string) => void }) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<AdminAccount[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 2 || searching) return;
    setSearching(true);
    setError(null);
    try {
      setMatches(
        await api<AdminAccount[]>(`/admin/accounts?q=${encodeURIComponent(q)}`),
      );
    } catch (err) {
      setError(errorText(err, "Couldn't search accounts."));
    } finally {
      setSearching(false);
    }
  };

  return (
    <SignalPanel label="Find an account">
      <form onSubmit={search} className="flex flex-wrap gap-3 px-6 py-4">
        <Label htmlFor="account-search" className="sr-only">
          Username or email
        </Label>
        <Input
          id="account-search"
          value={query}
          placeholder="Username or email"
          className="max-w-sm"
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={searching || query.trim().length < 2}
        >
          {searching ? "Searching..." : "Search"}
        </Button>
        {error && (
          <p role="alert" className="w-full text-sm text-destructive">
            {error}
          </p>
        )}
      </form>
      {matches !== null &&
        (matches.length === 0 ? (
          <p className="border-t px-6 py-3 text-sm text-muted-foreground">
            No account matches.
          </p>
        ) : (
          <ul aria-label="Matching accounts" className="divide-y border-t">
            {matches.map((account) => (
              <li
                key={account.id}
                className="flex items-center justify-between gap-4 px-6 py-3 text-sm"
              >
                <span className="min-w-0 truncate">
                  <span className="font-medium">{account.username}</span>{" "}
                  <span className="text-muted-foreground">{account.email}</span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <span className="text-xs text-muted-foreground">
                    {planName(account.plan)}
                    {account.planSource === "complimentary" &&
                      " (complimentary)"}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onOpen(account.id)}
                  >
                    Open
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ))}
    </SignalPanel>
  );
}

/** The date part of an ISO date, for a date input. */
function dateInputValue(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

function AccountPlanPanel({
  detail,
  onChange,
}: {
  detail: AdminAccountPlan;
  onChange: (detail: AdminAccountPlan) => void;
}) {
  const current = detail.complimentary;
  const [plan, setPlan] = useState<"PRO" | "TEAM">(
    current?.plan === "TEAM" ? "TEAM" : "PRO",
  );
  const [seats, setSeats] = useState(current?.seats ?? 1);
  const [endsOn, setEndsOn] = useState(dateInputValue(current?.endsAt ?? null));
  const [note, setNote] = useState(current?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = `/admin/accounts/${encodeURIComponent(detail.account.id)}/complimentary-plan`;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body: GrantComplimentaryPlanRequest = {
        plan,
        seats: plan === "TEAM" ? seats : 1,
        // A chosen day ends at its start, midnight UTC.
        endsAt: endsOn ? `${endsOn}T00:00:00.000Z` : null,
        note: note.trim() || null,
      };
      onChange(
        await api<AdminAccountPlan>(path, {
          method: "PUT",
          body: JSON.stringify(body),
        }),
      );
    } catch (err) {
      setError(errorText(err, "Couldn't save the complimentary plan."));
    } finally {
      setSaving(false);
    }
  };

  const end = async () => {
    setSaving(true);
    setError(null);
    try {
      onChange(await api<AdminAccountPlan>(path, { method: "DELETE" }));
    } catch (err) {
      setError(errorText(err, "Couldn't end the complimentary plan."));
      setSaving(false);
    }
  };

  return (
    // The panel's eyebrow is uppercase, so the username and email, which
    // must show their real case, go in the body.
    <SignalPanel label="Account">
      <div className="space-y-2 px-6 py-4 text-sm">
        <p>
          <span className="font-medium">{detail.account.username}</span>{" "}
          <span className="text-muted-foreground">{detail.account.email}</span>
        </p>
        <p>
          <span className="text-muted-foreground">Plan: </span>
          {accountPlanLine(detail)}
        </p>
        {current && detail.paidSubscription && (
          <p role="status" className="text-destructive">
            This account also pays for {planName(detail.paidSubscription.plan)}{" "}
            in Stripe. Loreum leaves the subscription running; cancel or refund
            it in the Stripe dashboard if the complimentary plan replaces it.
          </p>
        )}
        {current?.grantedBy && (
          <p className="text-xs text-muted-foreground">
            Granted by {current.grantedBy} on{" "}
            {formatBillingDate(current.createdAt)}.
          </p>
        )}
      </div>

      <form onSubmit={save} className="space-y-4 border-t px-6 py-4">
        <div className="flex flex-wrap gap-4">
          <div className="space-y-1">
            <Label htmlFor="comp-plan">Plan</Label>
            <select
              id="comp-plan"
              value={plan}
              onChange={(e) => setPlan(e.target.value as "PRO" | "TEAM")}
              className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm"
            >
              <option value="PRO">Pro</option>
              <option value="TEAM">Team</option>
            </select>
          </div>
          {plan === "TEAM" && (
            <div className="space-y-1">
              <Label htmlFor="comp-seats">Seats</Label>
              <Input
                id="comp-seats"
                type="number"
                min={1}
                max={1000}
                value={seats}
                className="w-24"
                onChange={(e) =>
                  setSeats(Math.max(1, Math.floor(Number(e.target.value) || 1)))
                }
              />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="comp-ends">Ends on (optional)</Label>
            <Input
              id="comp-ends"
              type="date"
              value={endsOn}
              className="w-44"
              onChange={(e) => setEndsOn(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="comp-note">Private note</Label>
          <Textarea
            id="comp-note"
            value={note}
            maxLength={NOTE_MAX}
            placeholder="Why this account has it, for other admins"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving}>
            {saving
              ? "Saving..."
              : current
                ? "Save changes"
                : "Grant complimentary plan"}
          </Button>
          {current && (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => void end()}
            >
              End complimentary plan now
            </Button>
          )}
          {error && (
            <p role="alert" className="w-full text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </form>

      {detail.history.length > 0 && (
        <ul aria-label="Admin history" className="divide-y border-t text-sm">
          {detail.history.map((record) => (
            <li key={record.id} className="px-6 py-2.5">
              {historyLine(record)}
            </li>
          ))}
        </ul>
      )}
    </SignalPanel>
  );
}

const ACTIONS: Record<string, string> = {
  "complimentary_plan.granted": "granted a complimentary plan",
  "complimentary_plan.changed": "changed the complimentary plan",
  "complimentary_plan.ended": "ended the complimentary plan",
};

/** "January 1, 2027: site-admin granted a complimentary plan." */
function historyLine(record: AdminActionRecord): string {
  const when = formatBillingDate(record.createdAt);
  if (record.action === "complimentary_plan.expired") {
    return `${when}: the complimentary plan reached its end date.`;
  }
  const who = record.actor ?? "a deleted admin";
  return `${when}: ${who} ${ACTIONS[record.action] ?? record.action}.`;
}
