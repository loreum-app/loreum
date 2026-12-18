"use client";

import { useDecodedPathname } from "@/lib/use-route-params";
import Link from "next/link";
import { BookOpen, Network, Clock, ScrollText, Map } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMembership } from "@/lib/members";

interface BottomNavProps {
  projectSlug: string;
}

const navItems = [
  { icon: BookOpen, label: "Entities", href: "entities" },
  { icon: Network, label: "Relationships", href: "relationships" },
  { icon: Clock, label: "Timeline", href: "timeline" },
  { icon: ScrollText, label: "Lore", href: "lore" },
  // The API refuses the storyboard to players.
  { icon: Map, label: "Story", href: "storyboard", authorsOnly: true },
];

export function BottomNav({ projectSlug }: BottomNavProps) {
  const pathname = useDecodedPathname();
  const basePath = `/projects/${projectSlug}`;
  // A player, or an author viewing the world as one.
  const playerView = useMembership()?.role === "PLAYER";

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background md:hidden">
      <div className="flex h-14 items-center justify-around">
        {navItems
          .filter((item) => !(playerView && item.authorsOnly))
          .map((item) => {
            const href = `${basePath}/${item.href}`;
            const isActive =
              pathname === href || pathname.startsWith(`${href}/`);

            return (
              <Link
                key={item.href}
                href={href}
                className={cn(
                  "flex flex-col items-center gap-0.5 px-3 py-1.5 text-xs transition-colors",
                  isActive
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <item.icon className="h-5 w-5" />
                {item.label}
              </Link>
            );
          })}
      </div>
    </nav>
  );
}
