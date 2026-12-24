import { setTimeout as sleep } from "node:timers/promises";
import type { Person } from "./world";

interface ProbeAnswer {
  pauseMs: number;
  busy: number;
  rss: number;
  heapUsed: number;
  external: number;
}

/** A container that runs one API process (see api-host.mjs). */
export class ApiHost {
  constructor(readonly name: string) {}

  get origin(): string {
    return `http://${this.name}:3021`;
  }

  async control(path: string): Promise<unknown> {
    const res = await fetch(`http://${this.name}:9000${path}`, {
      method: "POST",
    });
    return res.json();
  }

  async startAndWait(): Promise<void> {
    await this.control("/start");
    for (;;) {
      const res = await fetch(`${this.origin}/v1/ready`).catch(() => null);
      if (res?.ok) return;
      await sleep(100);
    }
  }

  async probe(path = "/"): Promise<ProbeAnswer> {
    const res = await fetch(`http://${this.name}:9001${path}`);
    return (await res.json()) as ProbeAnswer;
  }

  async rooms(): Promise<number> {
    const res = await fetch(`${this.origin}/v1/health`);
    const health = (await res.json()) as { coEditing: { rooms: number } };
    return health.coEditing.rooms;
  }
}

export interface Observed {
  longestPauseMs: number;
  /** The share of each second in which the event loop had work, 0 to 1. */
  busy: number[];
  highestRssMb: number;
  requests: { ms: number[]; failed: Record<string, number> };
}

/**
 * Watches an API process while `work` runs: its event loop and memory each
 * second, and how fast it answers ordinary requests, 10 a second from
 * `readers` in turn.
 */
export async function observe<T>(
  host: ApiHost,
  readers: { person: Person; paths: string[] }[],
  work: () => Promise<T>,
): Promise<Observed & { result: T }> {
  const ms: number[] = [];
  const failed: Record<string, number> = {};
  const busy: number[] = [];
  let longestPauseMs = 0;
  let highestRss = 0;
  let done = false;
  await host.probe();

  const look = async () => {
    const { pauseMs, rss, busy: share } = await host.probe();
    busy.push(share);
    longestPauseMs = Math.max(longestPauseMs, pauseMs);
    highestRss = Math.max(highestRss, rss);
  };
  const watching = (async () => {
    while (!done) {
      await sleep(1_000);
      // The process can be stopped meanwhile.
      await look().catch(() => undefined);
    }
  })();
  const open = new Set<Promise<void>>();
  const ask = async (turn: number) => {
    const { person, paths } = readers[turn % readers.length]!;
    const path = paths[Math.floor(turn / readers.length) % paths.length]!;
    const startedAt = performance.now();
    let outcome: string;
    try {
      const res = await fetch(`${host.origin}${path}`, {
        headers: person.headers,
        signal: AbortSignal.timeout(30_000),
      });
      await res.arrayBuffer();
      outcome = String(res.status);
    } catch {
      outcome = "no answer";
    }
    if (outcome === "200") ms.push(performance.now() - startedAt);
    else failed[outcome] = (failed[outcome] ?? 0) + 1;
  };
  const asking = (async () => {
    for (let turn = 0; !done; turn++) {
      const asked = ask(turn).finally(() => open.delete(asked));
      open.add(asked);
      await sleep(100);
    }
    await Promise.all(open);
  })();

  try {
    const result = await work();
    await look().catch(() => undefined);
    return {
      result,
      longestPauseMs,
      busy,
      highestRssMb: highestRss / 2 ** 20,
      requests: { ms, failed },
    };
  } finally {
    done = true;
    await Promise.all([watching, asking]);
  }
}

export function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * share))
  ]!;
}

export function spread(values: number[]): string {
  if (!values.length) return "none";
  const [median, high, longest] = [0.5, 0.95, 1].map((share) =>
    Math.round(percentile(values, share)),
  );
  return `${median} / ${high} / ${longest}`;
}
