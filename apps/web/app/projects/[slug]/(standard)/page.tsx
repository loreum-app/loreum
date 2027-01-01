"use client";

import { AuthorDashboard } from "@/components/dashboard/author-dashboard";
import { PlayerHome } from "@/components/members/player-home";
import { useMembership } from "@/lib/members";

export default function ProjectPage() {
  const membership = useMembership();
  // A player, or an author viewing the world as one, gets the player home.
  if (membership?.role === "PLAYER") {
    return <PlayerHome membership={membership} />;
  }
  return <AuthorDashboard />;
}
