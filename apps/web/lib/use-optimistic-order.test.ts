import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { useOptimisticOrder } from "./use-optimistic-order";

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useOptimisticOrder", () => {
  it("shows a new order before its save finishes and keeps it after success", async () => {
    const { result } = renderHook(() => useOptimisticOrder(["a", "b"]));
    const save = deferred();
    let done!: Promise<void>;
    act(() => {
      done = result.current.move(["b", "a"], () => save.promise);
    });
    expect(result.current.order).toEqual(["b", "a"]);
    expect(result.current.saving).toBe(true);

    await act(async () => {
      save.resolve();
      await done;
    });
    expect(result.current.order).toEqual(["b", "a"]);
    expect(result.current.saving).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("returns to the last saved order and reports the server's message when a save fails", async () => {
    const { result } = renderHook(() => useOptimisticOrder(["a", "b", "c"]));
    await act(async () => {
      await result.current.move(["b", "a", "c"], async () => {});
    });

    await act(async () => {
      await result.current.move(["c", "b", "a"], async () => {
        throw new ApiError(409, {}, "This chapter's scenes changed.");
      });
    });
    expect(result.current.order).toEqual(["b", "a", "c"]);
    expect(result.current.error).toBe("This chapter's scenes changed.");
  });

  it("drops saves queued on top of one that failed", async () => {
    const { result } = renderHook(() => useOptimisticOrder(["a", "b", "c"]));
    const first = deferred();
    const sent: string[] = [];
    let done!: Promise<void>;
    act(() => {
      result.current.move(["b", "a", "c"], () => {
        sent.push("first");
        return first.promise;
      });
      done = result.current.move(["b", "c", "a"], async () => {
        sent.push("second");
      });
    });

    await act(async () => {
      first.reject(new Error("offline"));
      await done;
    });
    expect(sent).toEqual(["first"]);
    expect(result.current.order).toEqual(["a", "b", "c"]);
    expect(result.current.error).toBe(
      "Couldn't save the new order. Check your connection and try again.",
    );
  });

  it("keeps a replace made while a move was saving when a later move fails", async () => {
    const { result } = renderHook(() => useOptimisticOrder(["a", "b"]));
    const first = deferred();
    let done!: Promise<void>;
    act(() => {
      done = result.current.move(["b", "a"], () => first.promise);
    });
    act(() => {
      result.current.replace((current) => [...current, "c"]);
    });
    expect(result.current.order).toEqual(["b", "a", "c"]);
    await act(async () => {
      first.resolve();
      await done;
    });

    await act(async () => {
      await result.current.move(["c", "b", "a"], async () => {
        throw new Error("offline");
      });
    });
    expect(result.current.order).toEqual(["b", "a", "c"]);
  });

  it("keeps changes made through replace when a later move is rolled back", async () => {
    const { result } = renderHook(() => useOptimisticOrder(["a", "b"]));
    act(() => {
      result.current.replace((current) => [...current, "c"]);
    });
    await act(async () => {
      await result.current.move(["c", "a", "b"], async () => {
        throw new Error("offline");
      });
    });
    expect(result.current.order).toEqual(["a", "b", "c"]);
  });
});
