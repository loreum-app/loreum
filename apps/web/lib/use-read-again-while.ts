"use client";

import { useEffect, useRef } from "react";

const POLL_MS = 1_500;

/** Calls `readAgain` over and over while the server works on what it reads. */
export function useReadAgainWhile(busy: boolean, readAgain: () => unknown) {
  const latest = useRef(readAgain);
  useEffect(() => {
    latest.current = readAgain;
  });
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void latest.current(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [busy]);
}
