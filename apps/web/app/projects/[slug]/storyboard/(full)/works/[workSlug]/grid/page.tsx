"use client";

import { StoryGridView } from "@/components/storyboard/story-grid-view";
import { useRouteParams } from "@/lib/use-route-params";

export default function StoryGridPage() {
  const { slug, workSlug } = useRouteParams<{
    slug: string;
    workSlug: string;
  }>();
  return (
    <StoryGridView
      key={`${slug}/${workSlug}`}
      projectSlug={slug}
      workSlug={workSlug}
    />
  );
}
