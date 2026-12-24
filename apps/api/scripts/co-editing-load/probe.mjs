// Loaded into the API process with --import, so that the load test measures
// the built API without a change to it. Answers GET / with the longest pause
// of the event loop since the last request, how busy it was (0 to 1), and the
// memory in use.
import { createServer } from "node:http";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import process from "node:process";
import { isMainThread } from "node:worker_threads";

const RESOLUTION_MS = 5;

// The API's worker threads load this file too.
if (isMainThread) {
  const delay = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  delay.enable();
  let before = performance.eventLoopUtilization();
  createServer((req, res) => {
    if (req.url === "/gc") globalThis.gc();
    const { rss, heapUsed, external } = process.memoryUsage();
    const pauseMs = Math.max(0, delay.max / 1e6 - RESOLUTION_MS);
    delay.reset();
    const now = performance.eventLoopUtilization();
    const busy = performance.eventLoopUtilization(now, before).utilization;
    before = now;
    res.end(JSON.stringify({ pauseMs, busy, rss, heapUsed, external }));
  }).listen(Number(process.env.PROBE_PORT));
}
