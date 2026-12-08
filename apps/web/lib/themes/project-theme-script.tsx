import type { ProjectTheme } from "@loreum/types";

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
  return (
    <script
      dangerouslySetInnerHTML={{ __html: call.replace(/</g, "\\u003c") }}
    />
  );
}

/**
 * Restores Loreum in the person's own mode while the server-rendered HTML is
 * parsed, for a page outside any world served at a world's address (the root
 * not-found page). Without it the boot script would paint a remembered
 * world's theme, or hide the page while it waits for one.
 */
export function ClearProjectThemeScript() {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html:
          "window.__loreumTheme&&window.__loreumTheme.clearProjectTheme()",
      }}
    />
  );
}
