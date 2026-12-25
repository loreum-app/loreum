"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useBreadcrumbLabels } from "@/lib/breadcrumb-labels";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useMembership } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import {
  placeKind,
  readRecentPlaces,
  recentPlacesKey,
  rememberPlace,
  type RecentPlace,
} from "@/lib/search/recent-places";
import { useDecodedPathname } from "@/lib/use-route-params";
import { SearchDialog } from "./search-dialog";

/** Ctrl+K, or Command+K on a Mac, also on keyboards without a Latin K. */
function isSearchShortcut(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
    return false;
  }
  const key = event.key.toLowerCase();
  return key === "k" || (event.code === "KeyK" && !/^[a-z]$/.test(key));
}

const neverChanges = () => () => {};
const isApple = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Where the reader's recent places are kept, or null when they aren't. */
function useRecentPlacesKey(): string | null {
  const { user } = useAuth();
  const { project } = useProject();
  const membership = useMembership();
  // What an author opens while viewing as a player is not kept, and the
  // author's own places could name what the player can't see.
  if (!user || membership?.viewingAs) return null;
  return recentPlacesKey(project.id, user.id, membership?.role ?? "OWNER");
}

/** Remembers each record's page once the page has given its name. */
function useRememberedPage(key: string | null) {
  const { project } = useProject();
  const pathname = useDecodedPathname();
  const name = useBreadcrumbLabels()[pathname];
  const { types } = useCustomTypes();
  const kind = placeKind(project.slug, pathname, types ?? []);
  useEffect(() => {
    if (!key || !name || !kind) return;
    rememberPlace(key, { href: encodeURI(pathname), name, kind });
  }, [key, pathname, name, kind]);
}

/** The workspace's search button, its keyboard shortcut, and the dialog. */
export function WorkspaceSearch() {
  const { project } = useProject();
  const placesKey = useRecentPlacesKey();
  useRememberedPage(placesKey);
  const apple = useSyncExternalStore(neverChanges, isApple, () => false);
  const [open, setOpen] = useState(false);
  const [recentPlaces, setRecentPlaces] = useState<RecentPlace[]>([]);

  const changeOpen = (next: boolean) => {
    if (next) setRecentPlaces(placesKey ? readRecentPlaces(placesKey) : []);
    setOpen(next);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The text editor handles the shortcut itself, to add a link.
      if (event.defaultPrevented || !isSearchShortcut(event)) return;
      event.preventDefault();
      setRecentPlaces(placesKey ? readRecentPlaces(placesKey) : []);
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [placesKey]);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => changeOpen(true)}
        aria-label="Search this world"
        aria-keyshortcuts="Control+K Meta+K"
        className="ml-auto shrink-0 text-muted-foreground max-md:border-transparent max-md:bg-transparent"
      >
        <Search />
        <span className="max-md:hidden">Search</span>
        <kbd className="ml-4 font-mono text-[10px] max-md:hidden">
          {apple ? "⌘K" : "Ctrl K"}
        </kbd>
      </Button>
      <SearchDialog
        key={project.id}
        projectSlug={project.slug}
        open={open}
        onOpenChange={changeOpen}
        recentPlaces={recentPlaces}
        onVisit={(place) => {
          if (placesKey) rememberPlace(placesKey, place);
        }}
      />
    </>
  );
}
