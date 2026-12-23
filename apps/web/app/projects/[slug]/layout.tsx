import type { Metadata } from "next";
import { cookies } from "next/headers";
import { decodeRouteParams } from "@/lib/route-params";
import { ProjectThemeScript } from "@/lib/themes/project-theme-script";
import {
  PROJECT_THEME_COOKIE,
  projectThemeFromCookie,
} from "@/lib/themes/theme-cookie";
import { ProjectWorkspaceLayout } from "./project-workspace-layout";

// Shown until the world loads; then ProjectBreadcrumbs names each page.
export const metadata: Metadata = { title: "Loreum" };

/**
 * Renders the project's theme into the server HTML when the browser has been
 * here before (the runtime's per-project cookie), so a repeat visit paints in
 * the theme even when localStorage was cleared. A first visit has no cookie;
 * the boot script then keeps the page hidden until the project loads.
 * Reading cookies makes only this signed-in segment dynamic.
 */
export default async function ProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  // Next passes route params percent-encoded; the runtime remembers themes
  // under decoded slugs.
  const { slug } = decodeRouteParams(await params);
  const theme = projectThemeFromCookie(
    (await cookies()).get(PROJECT_THEME_COOKIE)?.value,
  );
  return (
    <>
      {theme && <ProjectThemeScript slug={slug} theme={theme} />}
      <ProjectWorkspaceLayout>{children}</ProjectWorkspaceLayout>
    </>
  );
}
