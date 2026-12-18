"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import type { MyWorldMembership, Project } from "@loreum/types";
import {
  SidebarProvider,
  SidebarInset,
  SidebarTrigger,
} from "@loreum/ui/sidebar";
import { TooltipProvider } from "@loreum/ui/tooltip";
import { ProjectProvider } from "@/lib/project-context";
import { CustomTypesProvider } from "@/lib/custom-types-context";
import { BuiltInTypeColorsProvider } from "@/lib/built-in-type-colors-context";
import { BreadcrumbLabelsProvider } from "@/lib/breadcrumb-labels";
import { ProjectSidebar } from "@/components/project-sidebar";
import { BottomNav } from "@/components/bottom-nav";
import { ProjectBreadcrumbs } from "@/components/project-breadcrumbs";
import { Separator } from "@loreum/ui/separator";
import { RichTextImagesProvider } from "@/components/references/image-context";
import { imageSrc, uploadImage } from "@/lib/images";
import { ProjectThemeScope } from "@/lib/themes/project-theme-scope";
import {
  ReadOnlyMemberBanner,
  ReadOnlyWorldBanner,
} from "@/components/billing/plan-limit-banners";
import { MembershipProvider } from "@/lib/members";
import { ViewAsBar } from "@/components/members/view-as-bar";
import { viewAsMemberId } from "@/lib/view-as";
import { stopViewingAs } from "@/lib/view-as-actions";

/**
 * The workspace shell. It loads the project on the client and applies the
 * project's theme while mounted; layout.tsx renders it.
 */
export function ProjectWorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useRouteParams<{ slug: string }>();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [project, setLoadedProject] = useState<Project | null>(null);
  // The context only exists once the project has loaded, so an updater always
  // receives a project.
  const setProject = useCallback(
    (update: Project | ((current: Project) => Project)) =>
      setLoadedProject((current) =>
        typeof update !== "function"
          ? update
          : current === null
            ? current
            : update(current),
      ),
    [],
  );
  const [loading, setLoading] = useState(true);
  // Null while collaboration is off, when the API hides the members routes.
  const [membership, setMembership] = useState<MyWorldMembership | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push("/auth/signin");
      return;
    }

    void Promise.allSettled([
      api<Project>(`/projects/${params.slug}`),
      api<MyWorldMembership>(`/projects/${params.slug}/members/me`),
    ]).then(([loaded, member]) => {
      const mine = member.status === "fulfilled" ? member.value : null;
      // A preview that the API no longer answers, such as one of a player who
      // has since left the world, ends; the world loads again as the author
      // sees it. Without this every request would keep the stale header.
      if (
        viewAsMemberId(params.slug) !== null &&
        (loaded.status === "rejected" || mine?.viewingAs == null)
      ) {
        void stopViewingAs(params.slug);
        return;
      }
      if (loaded.status === "rejected") {
        router.push("/projects");
        return;
      }
      setMembership(mine);
      setLoadedProject(loaded.value);
      setLoading(false);
    });
  }, [params.slug, user, authLoading, router]);

  // Rendered first in a fragment in both branches, so React keeps the same
  // scope from the loading state to the loaded workspace. A failed fetch
  // redirects away, which unmounts it and clears the theme.
  const themeScope = (
    <ProjectThemeScope slug={params.slug} theme={project?.theme ?? null} />
  );

  if (authLoading || loading || !project) {
    return (
      <>
        {themeScope}
        <div className="flex items-center justify-center py-24">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </>
    );
  }

  return (
    <>
      {themeScope}
      <MembershipProvider value={membership}>
        <ProjectProvider
          value={{
            project,
            setProject,
            viewerReadOnly: membership?.status === "READ_ONLY",
          }}
        >
          <CustomTypesProvider projectSlug={project.slug}>
            <BuiltInTypeColorsProvider projectSlug={project.slug}>
              <BreadcrumbLabelsProvider>
                {/* Every editor and renderer in the project uploads and shows
                  inline images, written as ![caption](image:<id>), through these. */}
                <RichTextImagesProvider
                  onUploadImage={(file) => uploadImage(project.slug, file)}
                  resolveImageSrc={imageSrc}
                >
                  <TooltipProvider>
                    <SidebarProvider>
                      <ProjectSidebar
                        projectSlug={project.slug}
                        projectName={project.name}
                      />
                      {/* Viewport minus the site app bar (h-14), so the shell fits exactly. */}
                      <SidebarInset className="h-[calc(100svh-3.5rem)] overflow-hidden">
                        {/* Sticky so the sidebar toggle stays reachable while content scrolls. */}
                        <header className="sticky top-0 z-20 flex h-10 shrink-0 items-center gap-2 border-b bg-background px-4 md:h-12">
                          <SidebarTrigger className="-ml-1" />
                          <Separator
                            orientation="vertical"
                            className="mx-1 h-4"
                          />
                          <ProjectBreadcrumbs
                            projectName={project.name}
                            projectSlug={project.slug}
                          />
                        </header>
                        {membership && (
                          <ViewAsBar
                            projectSlug={project.slug}
                            membership={membership}
                          />
                        )}
                        {/* The API refuses every write to a read-only world. */}
                        {project.readOnlySince ? (
                          <ReadOnlyWorldBanner />
                        ) : (
                          membership?.status === "READ_ONLY" && (
                            <ReadOnlyMemberBanner
                              ownerName={membership.world.ownerName}
                            />
                          )
                        )}
                        {/* The workspace owns its own scroll area rather than the page. */}
                        <div className="flex-1 overflow-y-auto pb-16 md:pb-0">
                          {children}
                        </div>
                      </SidebarInset>
                      <BottomNav projectSlug={project.slug} />
                    </SidebarProvider>
                  </TooltipProvider>
                </RichTextImagesProvider>
              </BreadcrumbLabelsProvider>
            </BuiltInTypeColorsProvider>
          </CustomTypesProvider>
        </ProjectProvider>
      </MembershipProvider>
    </>
  );
}
