"use client";

import { ReaderStory } from "@/components/storyboard/reader-pages";
import { StoryboardNoticesProvider } from "@/components/storyboard/storyboard-notices";
import { useMembership } from "@/lib/members";
import { useRouteParams } from "@/lib/use-route-params";

export default function StoryboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { slug } = useRouteParams<{ slug: string }>();
  // The pages below are the authors' own: they read and edit what a player,
  // or an author viewing the world as one, must not see.
  if (useMembership()?.role === "PLAYER") return <ReaderStory />;
  return (
    <StoryboardNoticesProvider projectSlug={slug}>
      {children}
    </StoryboardNoticesProvider>
  );
}
