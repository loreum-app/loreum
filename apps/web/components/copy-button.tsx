"use client";

import { useState } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { Button } from "@loreum/ui/button";

/** Copies a text, and shows for a moment whether that worked. */
export function CopyButton({
  label,
  icon: Icon,
  onOutcome,
  children: text,
}: {
  label: string;
  icon: LucideIcon;
  /** Told whether it was copied, to read it out. */
  onOutcome: (outcome: string) => void;
  /** Read when the button is pressed. */
  children: () => string;
}) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
      onOutcome("Copied");
    } catch {
      setState("failed");
      onOutcome("Couldn't copy");
    }
    // Emptied so that copying again is read out again.
    setTimeout(() => {
      setState("ready");
      onOutcome("");
    }, 1600);
  };
  return (
    <Button variant="outline" onClick={copy}>
      {state === "copied" ? <Check aria-hidden /> : <Icon aria-hidden />}
      {state === "copied"
        ? "Copied"
        : state === "failed"
          ? "Couldn't copy"
          : label}
    </Button>
  );
}
