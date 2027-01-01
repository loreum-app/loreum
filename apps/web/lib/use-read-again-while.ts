"use client";

import { useEffect, useRef } from "react";

const POLL_MS = 1_500;

/**
 * Calls `readAgain` over and over while the server works on what it reads. It
 * waits for the promise of the last call, so that slow reads don't pile up.
 */
export function useReadAgainWhile(busy: boolean, readAgain: () => unknown) {
  const latest = useRef(readAgain);
  useEffect(() => {
    latest.current = readAgain;
  });
  useEffect(() => {
    if (!busy) return;
    let isReading = false;
    const read = async () => {
      if (isReading) return;
      isReading = true;
      try {
        await latest.current();
      } finally {
        isReading = false;
      }
    };
    const timer = window.setInterval(() => void read(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [busy]);
}
