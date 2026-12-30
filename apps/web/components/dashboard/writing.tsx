import type { ProjectSummaryWriting, SceneDraftStatus } from "@loreum/types";
import { DRAFT_STATUSES } from "@/lib/storyboard";
import { cn } from "@/lib/utils";
import { DashboardCard } from "./dashboard-card";

/**
 * One hue that grows stronger as a scene nears its final draft, made from the
 * theme's own colors so that it reads the same way in light and dark themes.
 */
const STATUS_FILL: Record<SceneDraftStatus, string> = {
  final: "bg-[color-mix(in_oklab,var(--chart-1),var(--foreground)_45%)]",
  revising: "bg-chart-1",
  drafting: "bg-[color-mix(in_oklab,var(--chart-1),var(--card)_50%)]",
  outline: "bg-[color-mix(in_oklab,var(--muted-foreground),var(--card)_60%)]",
};

const FINAL_FIRST = [...DRAFT_STATUSES].reverse();

function Figure({ count, noun }: { count: number; noun: string }) {
  return (
    <li>
      <span className="mr-1.5 font-display text-2xl font-semibold tracking-[-0.02em] tabular-nums">
        {count.toLocaleString("en-US")}
      </span>
      {count === 1 ? noun : `${noun}s`}
    </li>
  );
}

/** How much is written, and how far along the scenes are. */
export function Writing({
  projectSlug,
  writing,
  works,
}: {
  projectSlug: string;
  writing: ProjectSummaryWriting;
  works: number;
}) {
  const { words, scenes, scenesByDraftStatus } = writing;
  const statuses = FINAL_FIRST.map(({ value, label }) => ({
    value,
    label,
    count: scenesByDraftStatus?.[value] ?? 0,
  })).filter(({ count }) => count > 0);

  return (
    <DashboardCard
      title="Writing"
      link={{
        label: "Open storyboard",
        href: `/projects/${projectSlug}/storyboard`,
      }}
    >
      {works === 0 && scenes === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No works yet. A work, such as a novel or a game, holds your scenes.
        </p>
      ) : (
        <ul className="mt-2 flex flex-wrap items-baseline gap-x-9 gap-y-1 text-sm">
          <Figure count={words} noun="word" />
          <Figure count={scenes} noun="scene" />
          <Figure count={works} noun="work" />
        </ul>
      )}
      {statuses.length > 0 && (
        <>
          <div
            role="img"
            aria-label={`Scenes by draft status: ${statuses
              .map(({ label, count }) => `${count} ${label.toLowerCase()}`)
              .join(", ")}`}
            className="mt-3.5 flex h-3 gap-0.5 overflow-hidden rounded-full"
          >
            {statuses.map(({ value, count }) => (
              <span
                key={value}
                className={cn("min-w-1", STATUS_FILL[value])}
                style={{ flexGrow: count, flexBasis: 0 }}
              />
            ))}
          </div>
          {/* The bar's own name reads the same counts out. */}
          <ul
            aria-hidden
            className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground"
          >
            {statuses.map(({ value, label, count }) => (
              <li key={value} className="flex items-center gap-1.5">
                <span
                  className={cn("size-2.5 rounded-sm", STATUS_FILL[value])}
                />
                {label} {count}
              </li>
            ))}
          </ul>
        </>
      )}
    </DashboardCard>
  );
}
