"use client";

import { useSyncExternalStore } from "react";
import type { ProjectTheme } from "@loreum/types";
import { useCspNonce } from "@/lib/csp-nonce";

/**
 * Renders an inline script that runs only from the server-rendered HTML.
 *
 * React never runs a script it creates in the browser, and warns about one in
 * development. When a layout mounts by client navigation, ProjectThemeScope
 * and NoProjectThemeScope apply the theme instead, so the browser render
 * marks the element as a data block. Server rendering and hydration both use
 * the server snapshot, so the hydrated markup matches what the server sent.
 */
function FirstPaintScript({ code }: { code: string }) {
  const createdInBrowser = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
  const nonce = useCspNonce();
  return (
    <script
      nonce={nonce}
      // Browsers hide a nonce from scripts, so hydration can't compare it.
      suppressHydrationWarning
      type={createdInBrowser ? "application/json" : undefined}
      dangerouslySetInnerHTML={{ __html: code }}
    />
  );
}

function subscribeToNothing(): () => void {
  return () => {};
}

/**
 * Applies a world's theme while the server-rendered HTML is parsed, before the
 * first paint. The boot script in <head> has already installed the runtime.
 */
export function ProjectThemeScript({
  slug,
  theme,
}: {
  slug: string;
  theme: ProjectTheme;
}) {
  const call = `window.__loreumTheme&&window.__loreumTheme.applyProjectTheme(${JSON.stringify(theme)},${JSON.stringify(slug)})`;
  return <FirstPaintScript code={call.replace(/</g, "\\u003c")} />;
}

/**
 * Restores Loreum in the person's own mode while the server-rendered HTML is
 * parsed, for a page outside any world served at a world's address (the root
 * not-found page). Without it the boot script would paint a remembered
 * world's theme, or hide the page while it waits for one.
 */
export function ClearProjectThemeScript() {
  return (
    <FirstPaintScript code="window.__loreumTheme&&window.__loreumTheme.clearProjectTheme()" />
  );
}
