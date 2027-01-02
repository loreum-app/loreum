import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readBillingAvailability } from "./server-billing";

vi.mock("next/cache", () => ({ unstable_cache: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));

const fetched = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetched);
  vi.stubEnv("API_INTERNAL_URL", "http://127.0.0.1:3021/v1");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("reads what is on sale from the API on this machine and keeps it a minute", async () => {
  fetched.mockResolvedValue(Response.json({ checkout: true, team: false }));

  expect(await readBillingAvailability()).toEqual({
    checkout: true,
    team: false,
  });
  expect(fetched).toHaveBeenCalledExactlyOnceWith(
    "http://127.0.0.1:3021/v1/billing/availability",
    { next: { revalidate: 60 }, signal: expect.any(AbortSignal) },
  );
});

it("doesn't know what is on sale when the API fails or can't be reached", async () => {
  fetched.mockResolvedValueOnce(new Response("busy", { status: 503 }));
  expect(await readBillingAvailability()).toBeNull();

  fetched.mockRejectedValueOnce(new TypeError("fetch failed"));
  expect(await readBillingAvailability()).toBeNull();
});
