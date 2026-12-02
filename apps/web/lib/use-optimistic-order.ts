"use client";

import { useCallback, useRef, useState } from "react";
import { ApiError } from "@/lib/api";

/**
 * An order (of chapters, scenes, or plot points) that changes on screen at
 * once and is saved in the background, one save at a time.
 *
 * `move` shows the new order immediately and queues its save. If a save
 * fails, the order goes back to the last one the server accepted, any saves
 * queued on top of the failed one are dropped (they were built on an order
 * that never happened), and `error` explains why. `replace` sets an order the
 * server already holds, e.g. after loading or after creating a scene.
 */
export function useOptimisticOrder<T>(initial: T) {
  const [order, setOrder] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const confirmed = useRef<T>(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  // Every replace in order, so a move that succeeds can carry forward the
  // replaces made while it was in flight.
  const replaced = useRef<((current: T) => T)[]>([]);

  const replace = useCallback((next: T | ((current: T) => T)) => {
    const resolve = (current: T) =>
      typeof next === "function" ? (next as (c: T) => T)(current) : next;
    replaced.current.push(resolve);
    confirmed.current = resolve(confirmed.current);
    setOrder(resolve);
  }, []);

  const move = useCallback((next: T, save: () => Promise<unknown>) => {
    setOrder(next);
    setError(null);
    setPending((n) => n + 1);
    const at = generation.current;
    const replacedBefore = replaced.current.length;
    queue.current = queue.current.then(async () => {
      try {
        if (at !== generation.current) return;
        await save();
        confirmed.current = replaced.current
          .slice(replacedBefore)
          .reduce((current, apply) => apply(current), next);
      } catch (err) {
        generation.current++;
        setOrder(confirmed.current);
        setError(
          err instanceof ApiError
            ? err.message
            : "Couldn't save the new order. Check your connection and try again.",
        );
      } finally {
        setPending((n) => n - 1);
      }
    });
    return queue.current;
  }, []);

  return {
    order,
    move,
    replace,
    error,
    clearError: () => setError(null),
    saving: pending > 0,
  };
}
