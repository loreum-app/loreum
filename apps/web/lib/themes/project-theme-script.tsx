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
  const call = `window.__loreumTheme.applyProjectTheme(${JSON.stringify(theme)},${JSON.stringify(slug)})`;
  return (
    <script
      dangerouslySetInnerHTML={{ __html: call.replace(/</g, "\\u003c") }}
    />
  );
}
