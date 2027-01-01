import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

/** The hook of a page that was just loaded, before it has any answer. */
async function freshHook() {
  vi.resetModules();
  return (await import("./use-imports-available")).useImportsAvailable;
}

describe("useImportsAvailable", () => {
  beforeEach(() => {
    vi.mocked(api).mockReset();
  });

  it("asks the server once for all the links of a page", async () => {
    vi.mocked(api).mockResolvedValue([]);
    const useImportsAvailable = await freshHook();
    const sidebar = renderHook(() => useImportsAvailable());
    const dashboard = renderHook(() => useImportsAvailable());
    expect(sidebar.result.current).toBe(false);

    await waitFor(() => expect(sidebar.result.current).toBe(true));
    expect(dashboard.result.current).toBe(true);
    expect(vi.mocked(api).mock.calls).toEqual([["/me/imports"]]);
  });

  it("says no when the server has no import routes", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(404, null, "Not found"));
    const useImportsAvailable = await freshHook();
    const { result } = renderHook(() => useImportsAvailable());
    await act(async () => {});

    expect(result.current).toBe(false);
  });

  it("asks again after a failure that says nothing about importing", async () => {
    vi.mocked(api).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const useImportsAvailable = await freshHook();
    renderHook(() => useImportsAvailable());
    await act(async () => {});
    vi.mocked(api).mockRejectedValueOnce(new ApiError(404, null, "Not found"));
    const { result } = renderHook(() => useImportsAvailable());
    await act(async () => {});

    expect(result.current).toBe(false);
    expect(api).toHaveBeenCalledTimes(2);
  });
});
