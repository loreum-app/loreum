import { SignalPanel } from "@/components/signal-panel";
import {
  ConsoleHud,
  GraphHud,
  StoryHud,
  TimelineHud,
  WikiHud,
} from "@/components/landing/hud";
import type { FeatureSlug } from "./data";

/*
 * The illustration for each feature page: the landing page's holographic
 * panels where one exists, otherwise a small panel drawn in the same style.
 * Content is from the "Ashen Reach" demo world.
 */

function EntityFigure() {
  const fields = [
    ["Role", "Cartographer"],
    ["Species", "Human"],
    ["Status", "Alive"],
    ["Rank in guild", "Journeyman"],
    ["Charts completed", "14"],
  ];
  return (
    <SignalPanel label="Character" meta="2 custom fields">
      <div className="p-6">
        <p className="font-display text-xl font-semibold tracking-[-0.02em]">
          Ilsa Vane
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Cartographer who charts the drowned coast and the lies buried in it.
        </p>
        <dl className="mt-5 divide-y rounded-lg border text-sm">
          {fields.map(([key, value], i) => (
            <div key={key} className="flex justify-between gap-4 px-4 py-2">
              <dt className="flex items-center gap-2 text-muted-foreground">
                {key}
                {i >= 3 && (
                  <span className="rounded border px-1.5 text-[10px] uppercase tracking-wider">
                    Custom
                  </span>
                )}
              </dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </SignalPanel>
  );
}

function LoreFigure() {
  const tree = [
    { title: "The Flood of Glass", depth: 0 },
    { title: "The western provinces", depth: 1 },
    { title: "The Tidewalker exodus", depth: 1 },
    { title: "The Ember Rite", depth: 0 },
    { title: "Guild Charter", depth: 0 },
    { title: "The sealed atlases", depth: 1 },
  ];
  return (
    <SignalPanel label="Lore" meta="History · Religion · Institutions">
      <ul className="space-y-1 p-6 text-sm">
        {tree.map((node) => (
          <li
            key={node.title}
            className="flex items-center gap-2 rounded-md px-2 py-1.5"
            style={{ paddingLeft: `${0.5 + node.depth * 1.25}rem` }}
          >
            <span
              aria-hidden
              className={
                node.depth === 0
                  ? "size-1.5 rounded-[1px] bg-signal"
                  : "size-1.5 rounded-full bg-muted-foreground/50"
              }
            />
            {node.title}
          </li>
        ))}
      </ul>
    </SignalPanel>
  );
}

function StyleGuideFigure() {
  const rules = [
    ["Point of view", "Close third person"],
    ["Tense", "Past"],
    ["Tone", "Melancholy, with dry humour"],
    ["Dialogue", "Short lines; no dialect spelling"],
  ];
  return (
    <SignalPanel label="Style guide" meta="The Ashen Reach">
      <dl className="divide-y">
        {rules.map(([key, value]) => (
          <div
            key={key}
            className="grid grid-cols-[8rem_1fr] gap-4 px-6 py-3 text-sm"
          >
            <dt className="text-muted-foreground">{key}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t px-6 py-4 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Nyra of the Shoals:</span>{" "}
        speaks in prices and tides, never says please.
      </p>
    </SignalPanel>
  );
}

function HistoryFigure() {
  const entries = [
    { op: "UPDATE", what: "Ilsa Vane", who: "Claude", undone: false },
    { op: "CREATE", what: "Saltmere lantern riots", who: "You", undone: false },
    { op: "DELETE", what: "Brother Ostin", who: "You", undone: true },
    { op: "UNDO", what: "Brother Ostin", who: "You", undone: false },
  ];
  return (
    <SignalPanel label="Change history" meta="4 entries">
      <ul className="divide-y">
        {entries.map((entry, i) => (
          <li
            key={i}
            className={
              entry.undone
                ? "flex items-center justify-between gap-4 px-6 py-3 text-sm opacity-50"
                : "flex items-center justify-between gap-4 px-6 py-3 text-sm"
            }
          >
            <span className="flex items-center gap-3">
              <span className="w-16 font-mono text-[11px] text-muted-foreground">
                {entry.op}
              </span>
              {entry.what}
            </span>
            <span className="text-xs text-muted-foreground">
              {entry.undone ? "undone" : entry.who}
            </span>
          </li>
        ))}
      </ul>
    </SignalPanel>
  );
}

function ConnectionsFigure() {
  const apps = [
    { name: "Claude", access: "Read and write" },
    { name: "Cursor", access: "Read only" },
  ];
  return (
    <SignalPanel label="Connected apps" meta="the-ashen-reach">
      <ul className="divide-y">
        {apps.map((app) => (
          <li
            key={app.name}
            className="flex items-center justify-between gap-4 px-6 py-4 text-sm"
          >
            <span className="flex items-center gap-3">
              <span className="flex size-8 items-center justify-center rounded-md border bg-muted font-display font-semibold">
                {app.name.slice(0, 1)}
              </span>
              <span>
                <span className="block font-medium">{app.name}</span>
                <span className="text-xs text-muted-foreground">
                  {app.access}
                </span>
              </span>
            </span>
            <span className="rounded-md border px-2.5 py-1 text-xs">
              Disconnect
            </span>
          </li>
        ))}
      </ul>
      <p className="border-t px-6 py-4 font-mono text-[11px] text-muted-foreground">
        API key · read only · expires in 30 days
      </p>
    </SignalPanel>
  );
}

function MapFigure() {
  // Positions are percentages of the drawing, which is 100 by 60.
  const places = [
    { name: "Saltmere", x: 18, y: 40 },
    { name: "Greywater Ford", x: 46, y: 30, waypoint: true },
    { name: "Ashen Hold", x: 80, y: 18 },
  ];
  return (
    <SignalPanel label="Map" meta="The Ashen Reach · 120 leagues across">
      <div className="p-6">
        <div className="relative aspect-[5/3] overflow-hidden rounded-lg border bg-muted/40">
          <svg
            aria-hidden
            viewBox="0 0 100 60"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
          >
            <polyline
              points="18,40 30,38 46,30 62,26 80,18"
              fill="none"
              stroke="color-mix(in oklch, var(--foreground) 35%, transparent)"
              strokeWidth="0.6"
              vectorEffect="non-scaling-stroke"
            />
            <polyline
              points="18,40 30,38 40,33"
              fill="none"
              stroke="var(--signal)"
              strokeWidth="2"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {places.map((place) => (
            <span
              key={place.name}
              className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1"
              style={{ left: `${place.x}%`, top: `${place.y}%` }}
            >
              <span
                className={
                  place.waypoint
                    ? "size-1.5 rounded-full bg-muted-foreground"
                    : "size-2.5 rounded-full border-2 border-card bg-signal shadow-[0_0_10px_var(--signal)]"
                }
              />
              <span className="whitespace-nowrap text-[10px] text-muted-foreground">
                {place.name}
              </span>
            </span>
          ))}
          <span
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border bg-card px-2 py-0.5 text-[10px] font-medium"
            style={{ left: "40%", top: "44%" }}
          >
            Ilsa Vane
          </span>
        </div>
        <div className="mt-4 flex items-center justify-between gap-4 text-sm">
          <span className="font-mono text-[11px] text-muted-foreground">
            Year 1182 AR
          </span>
          <span className="text-muted-foreground">
            Saltmere to Ashen Hold, 80 leagues
          </span>
        </div>
      </div>
    </SignalPanel>
  );
}

export function FeatureFigure({ slug }: { slug: FeatureSlug }) {
  switch (slug) {
    case "entities":
      return <EntityFigure />;
    case "knowledge-graph":
      return <GraphHud />;
    case "timeline":
      return <TimelineHud />;
    case "maps":
      return <MapFigure />;
    case "lore":
      return <LoreFigure />;
    case "storyboard":
      return <StoryHud />;
    case "style-guide":
      return <StyleGuideFigure />;
    case "public-wiki":
      return <WikiHud />;
    case "mcp":
      return <ConsoleHud />;
    case "change-history":
      return <HistoryFigure />;
    case "connections":
      return <ConnectionsFigure />;
  }
}
