"use client";

import { StoryboardNoticesProvider } from "@/components/storyboard/storyboard-notices";
import { useRouteParams } from "@/lib/use-route-params";

export default function StoryboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { slug } = useRouteParams<{ slug: string }>();
  return (
    <StoryboardNoticesProvider projectSlug={slug}>
      {children}
    </StoryboardNoticesProvider>
  );
}
