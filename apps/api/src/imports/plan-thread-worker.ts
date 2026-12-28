import { parentPort } from "node:worker_threads";
import type { ImportChoices } from "@loreum/types";
import type { SavedRecord } from "./plan/decide";
import { ImportPlan } from "./plan/import-plan";
import type { WorldSnapshot } from "./plan/world-snapshot";
import type { Proposal } from "./proposal";

export interface PlanInput {
  /** The stored Proposal as JSON. */
  proposal: Uint8Array;
  choices: ImportChoices;
  world: WorldSnapshot;
  saved: Record<string, SavedRecord>;
}

let plan: ImportPlan;

/** What PlanThread can ask of this thread. */
const calls = {
  open({ proposal, choices, world, saved }: PlanInput): void {
    const read = JSON.parse(new TextDecoder().decode(proposal)) as Proposal;
    plan = new ImportPlan(read, choices, world, saved);
  },
  review: (freeBytes: number) => ({
    review: plan.review(freeBytes),
    historyEntries: plan.historyEntries(),
  }),
  /** The review's names, kinds, and actions as choices that fix them. */
  confirmed: (): NonNullable<ImportChoices["records"]> =>
    Object.fromEntries(
      plan.records.map(({ proposed, name, kind, action, secret }) => [
        proposed.key,
        { name, kind, action, secret },
      ]),
    ),
  preview: (key: string) => plan.preview(key),
  saving: () => plan.saving(),
  contents: (keys: string[], imageIds: Map<number, string>) =>
    plan.contentsOfAll(keys, imageIds),
};
export type PlanCalls = typeof calls;

export interface PlanCall {
  name: keyof PlanCalls;
  args: unknown[];
}
export type PlanAnswer = { value: unknown } | { failed: string };

parentPort?.on("message", ({ name, args }: PlanCall) => {
  let answer: PlanAnswer;
  try {
    answer = {
      value: (calls[name] as (...args: unknown[]) => unknown)(...args),
    };
  } catch (error) {
    answer = { failed: (error as Error).stack ?? String(error) };
  }
  parentPort!.postMessage(answer);
});
