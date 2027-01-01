"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";

/** Shared by every link to the import page; it is the same for all worlds. */
let answer: Promise<boolean> | null = null;

function askServer(): Promise<boolean> {
  answer ??= api("/me/imports").then(
    () => true,
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return false;
      // Another failure says nothing about the setting, so the next link asks
      // again. The import page shows the failure, with a way to retry.
      answer = null;
      return true;
    },
  );
  return answer;
}

/**
 * Whether the server has importing turned on, which it answers with 404 when
 * it hasn't. False until it answers, so that a link never shows and then goes.
 */
export function useImportsAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let current = true;
    void askServer().then((on) => {
      if (current) setAvailable(on);
    });
    return () => {
      current = false;
    };
  }, []);
  return available;
}
