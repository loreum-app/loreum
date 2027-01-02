"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { Avatar, AvatarFallback, AvatarImage } from "@loreum/ui/avatar";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  ChartColumn,
  FolderOpen,
  LogOut,
  MessagesSquare,
  User,
} from "lucide-react";
import { DISCORD_INVITE_URL } from "@/lib/community";
import { PlanBadge } from "@/components/billing/plan-badge";

export function UserMenu() {
  const { user, loading, logout } = useAuth();

  if (loading) {
    return <div className="h-8 w-8 animate-pulse rounded-full bg-muted" />;
  }

  if (!user) {
    return (
      <Link href="/auth/signin">
        <Button variant="outline" size="sm">
          Sign in
        </Button>
      </Link>
    );
  }

  const initials = (user.displayName || user.username)
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Your account"
        className="relative flex h-8 items-center gap-2 rounded-full focus:outline-none"
      >
        <PlanBadge plan={user.plan} className="max-sm:hidden" />
        <Avatar className="h-8 w-8">
          <AvatarImage
            src={user.avatarUrl || undefined}
            alt={user.displayName || user.username}
          />
          <AvatarFallback>{initials}</AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <div className="flex items-center gap-2 p-2">
          <div className="flex flex-col space-y-1">
            <p className="flex items-center gap-2 text-sm font-medium leading-none">
              {user.displayName || user.username}
              <PlanBadge plan={user.plan} />
            </p>
            <p className="text-xs leading-none text-muted-foreground">
              {user.email}
            </p>
          </div>
        </div>
        <DropdownMenuSeparator />
        <Link href="/projects">
          <DropdownMenuItem>
            <FolderOpen className="mr-1 h-4 w-4" />
            Worlds
          </DropdownMenuItem>
        </Link>
        <Link href="/account">
          <DropdownMenuItem>
            <User className="mr-1 h-4 w-4" />
            Account
          </DropdownMenuItem>
        </Link>
        {user.roles.includes("ADMIN") && (
          <Link href="/admin">
            <DropdownMenuItem>
              <ChartColumn className="mr-1 h-4 w-4" />
              Admin
            </DropdownMenuItem>
          </Link>
        )}
        <a href={DISCORD_INVITE_URL} target="_blank" rel="noopener noreferrer">
          <DropdownMenuItem>
            <MessagesSquare className="mr-1 h-4 w-4" />
            Join the Discord
          </DropdownMenuItem>
        </a>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={logout}>
          <LogOut className="mr-1 h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
