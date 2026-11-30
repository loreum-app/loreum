import { SignalPanel } from "@/components/signal-panel";

/*
 * Holographic panels for the landing page: stylised renderings of Loreum's
 * graph, timeline, storyboard and MCP session, echoing the holograms in the
 * hero art. Drawn with theme tokens so they work in light and dark. Content is
 * from the "Ashen Reach" demo world.
 */

// --- Knowledge graph -------------------------------------------------------

type Kind = "character" | "location" | "organization";

const KIND_COLOR: Record<Kind, string> = {
  character: "var(--signal)",
  location: "var(--chart-2)",
  organization: "var(--chart-3)",
};

interface GraphNode {
  x: number;
  y: number;
  label: string;
  kind: Kind;
  focus?: boolean;
}

const nodes = {
  ilsa: { x: 300, y: 178, label: "Ilsa Vane", kind: "character", focus: true },
  maren: { x: 300, y: 48, label: "Maren Vane", kind: "character" },
  corvin: { x: 112, y: 96, label: "Corvin Hale", kind: "character" },
  guild: {
    x: 120,
    y: 268,
    label: "Cartographers' Guild",
    kind: "organization",
  },
  nyra: { x: 490, y: 96, label: "Nyra of the Shoals", kind: "character" },
  saltmere: { x: 500, y: 268, label: "Saltmere", kind: "location" },
  steps: { x: 512, y: 40, label: "The Shattered Steps", kind: "location" },
} satisfies Record<string, GraphNode>;

type NodeId = keyof typeof nodes;

const edges: { from: NodeId; to: NodeId; label: string; focus?: boolean }[] = [
  { from: "ilsa", to: "corvin", label: "apprentice of", focus: true },
  { from: "ilsa", to: "maren", label: "daughter of", focus: true },
  { from: "ilsa", to: "nyra", label: "uneasy allies", focus: true },
  { from: "ilsa", to: "guild", label: "member of", focus: true },
  { from: "corvin", to: "guild", label: "leads" },
  { from: "nyra", to: "saltmere", label: "operates from" },
  { from: "maren", to: "steps", label: "vanished at" },
];

function nodeWidth(label: string) {
  return label.length * 6.4 + 30;
}

export function GraphHud() {
  return (
    <SignalPanel label="Relationships" meta="7 entities · 7 links" grid>
      <svg
        viewBox="0 0 600 310"
        role="img"
        aria-label="A relationship graph centred on Ilsa Vane, linked to her mentor, her mother, an ally, and her guild"
        className="block h-auto w-full px-2 py-6"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        {edges.map((edge) => {
          const a: GraphNode = nodes[edge.from];
          const b: GraphNode = nodes[edge.to];
          return (
            <g key={`${edge.from}-${edge.to}`}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                style={{
                  stroke: edge.focus
                    ? "var(--signal)"
                    : "color-mix(in oklch, var(--foreground) 28%, transparent)",
                  strokeOpacity: edge.focus ? 0.75 : 1,
                }}
                strokeWidth={edge.focus ? 1.5 : 1}
              />
              <text
                x={(a.x + b.x) / 2}
                y={(a.y + b.y) / 2 + 3}
                textAnchor="middle"
                fontSize={9}
                style={{
                  fill: "var(--muted-foreground)",
                  fontFamily: "var(--font-mono)",
                  paintOrder: "stroke",
                  stroke: "var(--card)",
                  strokeWidth: 5,
                }}
              >
                {edge.label}
              </text>
            </g>
          );
        })}
        {Object.entries(nodes).map(([id, node]: [string, GraphNode]) => {
          const w = nodeWidth(node.label);
          return (
            <g
              key={id}
              transform={`translate(${node.x - w / 2} ${node.y - 14})`}
            >
              {node.focus && (
                <rect
                  x={-5}
                  y={-5}
                  width={w + 10}
                  height={38}
                  rx={10}
                  style={{ fill: "var(--signal)", opacity: 0.14 }}
                />
              )}
              <rect
                width={w}
                height={28}
                rx={7}
                style={{
                  fill: "var(--card)",
                  stroke: node.focus ? "var(--signal)" : "var(--border)",
                }}
              />
              <circle
                cx={13}
                cy={14}
                r={3.5}
                style={{ fill: KIND_COLOR[node.kind] }}
              />
              <text
                x={23}
                y={18}
                fontSize={11}
                style={{ fill: "var(--foreground)" }}
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>
    </SignalPanel>
  );
}

// --- Timeline --------------------------------------------------------------

const SPAN = 1200;

const eras = [
  { name: "Age of Glass", start: 0, end: 420, color: "var(--chart-2)" },
  { name: "The Flood", start: 420, end: 610, color: "var(--chart-3)" },
  { name: "Ember Years", start: 610, end: 1010, color: "var(--signal)" },
  { name: "Long Survey", start: 1010, end: 1200, color: "var(--chart-5)" },
];

const events = [
  { name: "The Archive is sealed", start: 380, end: 400, critical: true },
  { name: "The Flood of Glass", start: 420, end: 470, critical: true },
  { name: "Tidewalker exodus", start: 470, end: 540 },
  { name: "Kindling of Emberhold", start: 610, end: 650 },
  { name: "The Ash Schism", start: 880, end: 940 },
  { name: "Survey of the Shattered Steps", start: 1150, end: 1170 },
  {
    name: "Return of the Sunken Crown",
    start: 1175,
    end: 1185,
    critical: true,
  },
];

const pct = (value: number) => `${(value / SPAN) * 100}%`;

export function TimelineHud() {
  return (
    <SignalPanel label="Timeline" meta="Year 0 to 1200 AR">
      <div className="px-5 py-6 sm:px-6">
        <div className="relative flex h-7 overflow-hidden rounded-md">
          {eras.map((era) => (
            <div
              key={era.name}
              className="flex items-center overflow-hidden border-r border-card px-2 last:border-r-0"
              style={{
                width: pct(era.end - era.start),
                background: `color-mix(in oklch, ${era.color} 22%, transparent)`,
              }}
            >
              <span className="truncate text-[10px] font-medium">
                {era.name}
              </span>
            </div>
          ))}
        </div>

        <ul className="mt-4 space-y-2.5" aria-label="Events">
          {events.map((event) => {
            const late = event.start > 760;
            return (
              <li key={event.name} className="relative h-5">
                <span
                  className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full"
                  style={{
                    left: pct(event.start),
                    width: `max(${pct(event.end - event.start)}, 6px)`,
                    background: event.critical
                      ? "var(--signal)"
                      : "color-mix(in oklch, var(--foreground) 35%, transparent)",
                    boxShadow: event.critical
                      ? "0 0 10px var(--signal)"
                      : undefined,
                  }}
                />
                <span
                  className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] text-muted-foreground"
                  style={
                    late
                      ? { right: `calc(${pct(SPAN - event.start)} + 8px)` }
                      : { left: `calc(${pct(event.end)} + 10px)` }
                  }
                >
                  {event.name}
                </span>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex justify-between border-t pt-2 font-mono text-[10px] text-muted-foreground/80">
          {[0, 300, 600, 900, 1200].map((year) => (
            <span key={year}>{year}</span>
          ))}
        </div>
      </div>
    </SignalPanel>
  );
}

// --- Storyboard ------------------------------------------------------------

const beats = [
  { title: "The sealed atlas", cast: ["Ilsa", "Maren"] },
  { title: "Passage to Saltmere", cast: ["Ilsa", "Nyra"] },
  { title: "The drowned towers", cast: ["Ilsa", "Sera"] },
  { title: "Corvin's confession", cast: ["Corvin", "Ilsa"] },
];

const scenes = [
  {
    title: "A price in salt",
    pov: "Ilsa Vane",
    place: "Saltmere",
    event: "Year 1182",
  },
  { title: "The riot", pov: "Nyra of the Shoals", place: "Saltmere" },
];

export function StoryHud() {
  return (
    <SignalPanel label="Storyboard" meta="2 plotlines · 2 works">
      <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
        <div className="rounded-lg border bg-card p-4">
          <p className="eyebrow text-muted-foreground">Plotline</p>
          <p className="mt-1 font-display font-semibold">The Unmapped Sea</p>
          <ol className="mt-4 space-y-3">
            {beats.map((beat, i) => (
              <li key={beat.title} className="flex gap-3 text-sm">
                <span className="font-mono text-[11px] text-muted-foreground">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                  <p className="truncate">{beat.title}</p>
                  <p className="mt-0.5 flex gap-1">
                    {beat.cast.map((name) => (
                      <span
                        key={name}
                        className="rounded bg-muted px-1.5 py-px text-[10px] text-muted-foreground"
                      >
                        {name}
                      </span>
                    ))}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <p className="eyebrow text-muted-foreground">Book one · Chapter 2</p>
          <p className="mt-1 font-display font-semibold">
            Lanterns over Saltmere
          </p>
          <ul className="mt-4 space-y-3">
            {scenes.map((scene) => (
              <li key={scene.title} className="rounded-md border p-3">
                <p className="text-sm">{scene.title}</p>
                <dl className="mt-2 grid grid-cols-[3.5rem_1fr] gap-y-1 font-mono text-[10px] text-muted-foreground">
                  <dt>POV</dt>
                  <dd className="truncate text-foreground/80">{scene.pov}</dd>
                  <dt>Place</dt>
                  <dd className="truncate text-foreground/80">{scene.place}</dd>
                  {scene.event && (
                    <>
                      <dt>When</dt>
                      <dd className="truncate text-foreground/80">
                        {scene.event}
                      </dd>
                    </>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </SignalPanel>
  );
}

// --- Public wiki -----------------------------------------------------------

const infobox = [
  { key: "Role", value: "Cartographer" },
  { key: "Species", value: "Human" },
  { key: "Status", value: "Alive" },
  { key: "Guild", value: "Cartographers' Guild", link: true },
  { key: "Mentor", value: "Corvin Hale", link: true },
];

function WikiLink({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-foreground underline decoration-signal/70 decoration-[1.5px] underline-offset-[3px]">
      {children}
    </span>
  );
}

export function WikiHud() {
  return (
    <SignalPanel label="Public wiki" meta="loreum.app/worlds/the-ashen-reach">
      <div className="grid sm:grid-cols-[9.5rem_1fr]">
        <nav
          aria-hidden
          className="hidden border-r bg-muted/40 p-4 text-[13px] sm:block"
        >
          <p className="eyebrow text-muted-foreground">The Ashen Reach</p>
          <ul className="mt-3 space-y-1.5 text-muted-foreground">
            <li className="font-medium text-foreground">Characters</li>
            <li>Locations</li>
            <li>Organizations</li>
            <li>Timeline</li>
            <li>Lore</li>
            <li>Storyboard</li>
          </ul>
        </nav>
        <article className="p-5 sm:p-6">
          <p className="font-mono text-[10px] text-muted-foreground">
            Characters / Ilsa Vane
          </p>
          <div className="mt-3 flex flex-col gap-5 md:flex-row-reverse md:items-start">
            <dl className="shrink-0 rounded-lg border text-[12px] md:w-48">
              {infobox.map((row) => (
                <div
                  key={row.key}
                  className="flex justify-between gap-3 border-b px-3 py-1.5 last:border-b-0"
                >
                  <dt className="text-muted-foreground">{row.key}</dt>
                  <dd className="truncate text-right">
                    {row.link ? <WikiLink>{row.value}</WikiLink> : row.value}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="min-w-0">
              <h3 className="text-2xl tracking-[-0.03em]">Ilsa Vane</h3>
              <p className="mt-3 text-sm leading-relaxed text-foreground/85">
                A cartographer of the{" "}
                <WikiLink>Cartographers&apos; Guild</WikiLink> and apprentice to{" "}
                <WikiLink>Corvin Hale</WikiLink>. After her mother vanished on
                the <WikiLink>Survey of the Shattered Steps</WikiLink>, Ilsa set
                out to chart the <WikiLink>Drowned Coast</WikiLink> herself.
              </p>
              <p className="eyebrow mt-5 text-muted-foreground">Connections</p>
              <ul className="mt-2 flex flex-wrap gap-1.5 text-[12px]">
                {["Maren Vane", "Nyra of the Shoals", "Sera Mournwood"].map(
                  (name) => (
                    <li key={name} className="rounded-md border px-2 py-0.5">
                      {name}
                    </li>
                  ),
                )}
              </ul>
            </div>
          </div>
        </article>
      </div>
    </SignalPanel>
  );
}

// --- MCP session -----------------------------------------------------------

const calls = [
  { tool: "search_project", arg: '"Nyra passage price"', result: "3 matches" },
  {
    tool: "get_entity",
    arg: "nyra-of-the-shoals",
    result: "voice notes, 4 links",
  },
  { tool: "get_style_guide", arg: "", result: "close third, past tense" },
  {
    tool: "update_scene",
    arg: "a-price-in-salt",
    result: "1,240 words · recorded",
  },
];

export function ConsoleHud() {
  return (
    <SignalPanel label="MCP session" meta="Claude · the-ashen-reach">
      <div className="space-y-4 p-5 font-mono text-[12px] leading-relaxed sm:p-6">
        <p>
          <span className="font-semibold text-foreground">you</span>{" "}
          <span className="text-foreground/90">
            Draft the scene where Nyra names her price. Keep her voice.
          </span>
        </p>
        <ul className="space-y-1.5 border-l pl-4">
          {calls.map((call) => (
            <li key={call.tool} className="flex flex-wrap gap-x-2">
              <span className="text-muted-foreground">call</span>
              <span className="text-foreground">
                {call.tool}({call.arg})
              </span>
              <span className="text-muted-foreground/80">{call.result}</span>
            </li>
          ))}
        </ul>
        <p className="font-sans text-[13px] text-foreground/85">
          <span className="font-mono text-[12px] font-semibold text-foreground">
            claude
          </span>{" "}
          &ldquo;Passage costs salt,&rdquo; Nyra said, &ldquo;and salt costs
          more than you have.&rdquo;
        </p>
      </div>
    </SignalPanel>
  );
}
