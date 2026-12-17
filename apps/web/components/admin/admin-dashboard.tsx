import Link from "next/link";
import type {
  AdminFunnel,
  AdminMetrics,
  PeriodComparison,
  TopWorld,
} from "@loreum/types";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { SignalPanel } from "@/components/signal-panel";
import { WorldByline } from "@/components/world-byline";
import { formatBytes } from "@/lib/images";
import { WeeklyColumnChart } from "./weekly-column-chart";

const count = (value: number) => value.toLocaleString("en-US");

/** A change on a measure where up is good, with an arrow and words, never color alone. */
function Delta({ change, text }: { change: number; text: string }) {
  const tone =
    change > 0
      ? "text-diff-added-foreground"
      : change < 0
        ? "text-diff-removed-foreground"
        : "text-muted-foreground";
  const Icon = change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : Minus;
  return (
    <p className={`mt-2 flex items-start gap-1 text-xs ${tone}`}>
      <Icon aria-hidden className="mt-px size-3.5 shrink-0" />
      <span>{text}</span>
    </p>
  );
}

function signed(value: number): string {
  return value >= 0 ? `+${count(value)}` : `-${count(-value)}`;
}

function PeriodDelta({
  period,
  days,
}: {
  period: PeriodComparison;
  days: number;
}) {
  const change = period.current - period.previous;
  const before = `the ${days} days before (${count(period.previous)})`;
  if (change === 0) {
    return <Delta change={0} text={`No change from ${before}`} />;
  }
  // A rise from zero has no meaningful percentage.
  const percent =
    period.previous > 0
      ? ` (${change > 0 ? "+" : ""}${Math.round((change / period.previous) * 100)}%)`
      : "";
  return (
    <Delta change={change} text={`${signed(change)}${percent} vs ${before}`} />
  );
}

function GrowthDelta({ added, text }: { added: number; text: string }) {
  return <Delta change={added} text={`${signed(added)} ${text}`} />;
}

function StatTile({
  label,
  value,
  detail,
  children,
}: {
  label: string;
  value: string;
  detail?: string;
  /** The change line, or a note saying why there is none. */
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-[var(--panel-shadow)]">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-3xl font-semibold tracking-[-0.03em]">
        {value}
      </p>
      {detail && (
        <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
      )}
      {children}
    </div>
  );
}

function NoHistory({ text }: { text: string }) {
  return <p className="mt-2 text-xs text-muted-foreground">{text}</p>;
}

const NO_EARLIER_VISITS =
  "Only each account's latest visit is kept, so there is no earlier figure.";

function StatTiles({ metrics }: { metrics: AdminMetrics }) {
  const { users, signUps, activeUsers, usersWhoMadeChanges } = metrics;
  const { aiConnections, worlds, imageStorage } = metrics;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <StatTile label="Accounts" value={count(users.total)}>
        <GrowthDelta added={users.newLast30Days} text="in the last 30 days" />
      </StatTile>
      <StatTile
        label="Sign-ups, last 7 days"
        value={count(signUps.last7Days.current)}
      >
        <PeriodDelta period={signUps.last7Days} days={7} />
      </StatTile>
      <StatTile
        label="Sign-ups, last 30 days"
        value={count(signUps.last30Days.current)}
      >
        <PeriodDelta period={signUps.last30Days} days={30} />
      </StatTile>
      <StatTile
        label="Returning users"
        value={count(metrics.returningUsers)}
        detail="Joined over 30 days ago, active in the last 30"
      >
        <NoHistory text={NO_EARLIER_VISITS} />
      </StatTile>

      <StatTile
        label="Users who made changes, last 7 days"
        value={count(usersWhoMadeChanges.last7Days.current)}
      >
        <PeriodDelta period={usersWhoMadeChanges.last7Days} days={7} />
      </StatTile>
      <StatTile
        label="Users who made changes, last 30 days"
        value={count(usersWhoMadeChanges.last30Days.current)}
      >
        <PeriodDelta period={usersWhoMadeChanges.last30Days} days={30} />
      </StatTile>
      <StatTile
        label="Active users, last 7 days"
        value={count(activeUsers.last7Days)}
        detail="Signed in or used the app"
      >
        <NoHistory text={NO_EARLIER_VISITS} />
      </StatTile>
      <StatTile
        label="Active users, last 30 days"
        value={count(activeUsers.last30Days)}
        detail="Signed in or used the app"
      >
        <NoHistory text={NO_EARLIER_VISITS} />
      </StatTile>

      <StatTile label="Worlds" value={count(worlds.total)}>
        <GrowthDelta
          added={worlds.createdLast30Days}
          text="created in the last 30 days"
        />
      </StatTile>
      <StatTile
        label="Public worlds"
        value={count(worlds.public)}
        detail="Listed in the worlds directory"
      >
        <NoHistory text="Changes to a world's visibility are not recorded, so there is no earlier figure." />
      </StatTile>
      <StatTile
        label="AI client connections"
        value={count(aiConnections.active)}
        detail={`${count(aiConnections.usersWithActive)} ${aiConnections.usersWithActive === 1 ? "account" : "accounts"} connected`}
      >
        <GrowthDelta
          added={aiConnections.connectedLast30Days}
          text="connected in the last 30 days"
        />
      </StatTile>
      <StatTile
        label="Image storage"
        value={formatBytes(imageStorage.totalBytes)}
        detail={`${formatBytes(imageStorage.originalBytes)} originals, ${formatBytes(imageStorage.resizedBytes)} resized copies`}
      >
        <Delta
          change={imageStorage.addedLast30DaysBytes}
          text={`+${formatBytes(imageStorage.addedLast30DaysBytes)} uploaded in the last 30 days`}
        />
      </StatTile>
    </div>
  );
}

const FUNNEL_STEPS: {
  key: keyof AdminFunnel;
  label: string;
  nested: boolean;
}[] = [
  { key: "signedUp", label: "Signed up", nested: true },
  { key: "createdWorld", label: "Created a world", nested: true },
  {
    key: "worldWith10Entities",
    label: "Has a world with 10+ entities",
    nested: true,
  },
  {
    key: "worldWith50Entities",
    label: "Has a world with 50+ entities",
    nested: true,
  },
  { key: "connectedAiClient", label: "Connected an AI client", nested: false },
];

function percentOf(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "0%";
}

function Funnel({ funnel }: { funnel: AdminFunnel }) {
  const whole = funnel.signedUp;
  return (
    <div className="admin-viz">
      <ol aria-label="Funnel steps" className="space-y-4">
        {FUNNEL_STEPS.map((step, index) => {
          const value = funnel[step.key];
          const previousStep = index > 0 ? FUNNEL_STEPS[index - 1] : undefined;
          const fromPrevious =
            previousStep && step.nested
              ? `${percentOf(value, funnel[previousStep.key])} of the step above`
              : null;
          return (
            <li key={step.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span>{step.label}</span>
                <span className="font-semibold tabular-nums">
                  {count(value)}
                </span>
              </div>
              <div className="mt-1.5 h-4">
                <div
                  className="h-full rounded-r-[4px]"
                  style={{
                    width: `${whole > 0 ? (value / whole) * 100 : 0}%`,
                    background: `var(--viz-funnel-${index + 1})`,
                  }}
                />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {index === 0
                  ? "Every account"
                  : [`${percentOf(value, whole)} of sign-ups`, fromPrevious]
                      .filter(Boolean)
                      .join(", ")}
              </p>
            </li>
          );
        })}
      </ol>
      <p className="mt-5 border-t pt-3 text-xs leading-relaxed text-muted-foreground">
        Each step counts accounts by their largest world. An AI connection
        counts whatever the world&apos;s size, including connections since
        revoked.
      </p>
    </div>
  );
}

const PROVIDER_NAMES: Record<string, string> = {
  google: "Google",
  discord: "Discord",
  microsoft: "Microsoft",
  linkedin: "LinkedIn",
};

function Providers({
  providers,
  totalUsers,
}: {
  providers: AdminMetrics["signInProviders"];
  totalUsers: number;
}) {
  return (
    <div className="admin-viz">
      <ul aria-label="Sign-in providers" className="space-y-4">
        {providers.map((provider) => (
          <li key={provider.provider}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>
                {PROVIDER_NAMES[provider.provider] ?? provider.provider}
                {!provider.offered && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    Not offered
                  </span>
                )}
              </span>
              <span className="font-semibold tabular-nums">
                {count(provider.users)}
              </span>
            </div>
            <div className="mt-1.5 h-2 rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-(--viz-series)"
                style={{
                  width: `${totalUsers > 0 ? (provider.users / totalUsers) * 100 : 0}%`,
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-5 border-t pt-3 text-xs leading-relaxed text-muted-foreground">
        Bars show each provider&apos;s share of all accounts. Each account signs
        in with one provider. The sign-in page no longer offers a provider
        marked not offered, and its accounts are still counted.
      </p>
    </div>
  );
}

function TopWorlds({ worlds }: { worlds: TopWorld[] }) {
  if (worlds.length === 0) {
    return (
      <p className="px-6 py-5 text-sm text-muted-foreground">
        No world has changed in the last 30 days.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table
        aria-label="Most active worlds"
        className="w-full text-left text-sm"
      >
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="px-6 py-2.5 font-normal">
              World
            </th>
            <th scope="col" className="px-6 py-2.5 font-normal">
              Credit
            </th>
            <th scope="col" className="px-6 py-2.5 text-right font-normal">
              Changes, last 30 days
            </th>
            <th scope="col" className="px-6 py-2.5 text-right font-normal">
              Entities
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {worlds.map((world, index) => (
            <tr
              key={
                world.visibility === "PUBLIC" ? world.slug : `private-${index}`
              }
            >
              <td className="px-6 py-3">
                {world.visibility === "PUBLIC" ? (
                  <>
                    <Link
                      href={`/worlds/${world.slug}`}
                      className="font-medium text-link hover:underline"
                    >
                      {world.name}
                    </Link>
                    <span className="block font-mono text-xs text-muted-foreground">
                      {world.slug}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Private world</span>
                )}
              </td>
              <td className="px-6 py-3">
                {world.visibility === "PUBLIC" ? (
                  world.credit ? (
                    <WorldByline credit={world.credit} />
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      No credit
                    </span>
                  )
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Not shown
                  </span>
                )}
              </td>
              <td className="px-6 py-3 text-right tabular-nums">
                {count(world.changesLast30Days)}
              </td>
              <td className="px-6 py-3 text-right tabular-nums">
                {count(world.entities)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The admin dashboard's body for one set of figures. */
export function AdminDashboard({ metrics }: { metrics: AdminMetrics }) {
  return (
    <div className="space-y-6">
      <StatTiles metrics={metrics} />

      <div className="grid gap-6 lg:grid-cols-2">
        <SignalPanel label="Sign-ups per week" meta="Last 26 weeks">
          <div className="px-5 pb-5 pt-8">
            <WeeklyColumnChart
              title="Sign-ups"
              weeks={metrics.weeklySignUps}
              unit={["sign-up", "sign-ups"]}
            />
          </div>
        </SignalPanel>
        <SignalPanel
          label="Users who made changes per week"
          meta="Last 26 weeks"
        >
          <div className="px-5 pb-5 pt-8">
            <WeeklyColumnChart
              title="Users who made changes"
              weeks={metrics.weeklyUsersWhoMadeChanges}
              unit={["user who made changes", "users who made changes"]}
            />
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Accounts that changed a world in the app, with an API key, or
              through an AI client. People who only read are not counted.
            </p>
          </div>
        </SignalPanel>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <SignalPanel label="Funnel">
          <div className="p-6">
            <Funnel funnel={metrics.funnel} />
          </div>
        </SignalPanel>
        <SignalPanel label="Sign-in providers">
          <div className="p-6">
            <Providers
              providers={metrics.signInProviders}
              totalUsers={metrics.users.total}
            />
          </div>
        </SignalPanel>
      </div>

      <SignalPanel label="Most active worlds" meta="Last 30 days">
        <TopWorlds worlds={metrics.topWorlds} />
      </SignalPanel>
    </div>
  );
}
