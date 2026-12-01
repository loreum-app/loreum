"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { SignalFrame, SignalDot } from "@/components/signal-panel";

/** Framed mono code sample with a copy button. Never sits on the grid. */
export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard access can be denied (insecure origin, permissions); the
      // code stays selectable, so there is nothing further to do.
    }
  };

  return (
    <SignalFrame className="my-5 overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <span className="eyebrow flex items-center gap-2 text-muted-foreground">
          <SignalDot />
          {label ?? "Code"}
        </span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy code"}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {copied ? (
            <Check className="size-3.5" />
          ) : (
            <Copy className="size-3.5" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-relaxed text-foreground/90">
        <code>{code}</code>
      </pre>
    </SignalFrame>
  );
}
