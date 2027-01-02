import { getQueueToken } from "@nestjs/bullmq";
import type { Queue } from "bullmq";
import { expect, it } from "vitest";
import { createTestApp } from "./helpers";

it("starts a test app without the jobs that run by the clock", async () => {
  const { app } = await createTestApp();
  const queue = app.get<Queue>(getQueueToken("maintenance"), { strict: false });

  expect(await queue.getJobSchedulers()).toEqual([]);

  await app.close();
});
