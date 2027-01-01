"use client";

import Link from "next/link";
import {
  BookOpen,
  ChevronRight,
  FileUp,
  History,
  Link2Off,
  ListChecks,
  Printer,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@loreum/ui/sidebar";
import { useDecodedPathname } from "@/lib/use-route-params";
import { useMembership, useWorldAccess } from "@/lib/members";
import { useImportsAvailable } from "@/lib/use-imports-available";

interface Tool {
  icon: LucideIcon;
  label: string;
  href: string;
}

/** The tools the signed-in person may use in a world. */
function useTools(projectSlug: string): Tool[] {
  const { canAuthor } = useWorldAccess();
  const canImport = useImportsAvailable();
  // A player, or an author viewing the world as one.
  const playerView = useMembership()?.role === "PLAYER";
  const base = `/projects/${projectSlug}`;
  const worldBible = {
    icon: Printer,
    label: "World bible",
    href: `${base}/world-bible`,
  };
  const history = { icon: History, label: "History", href: `${base}/history` };
  if (playerView) return [worldBible, history];
  return [
    ...(canAuthor && canImport
      ? [
          {
            icon: FileUp,
            label: "Import files",
            href: `/import?world=${encodeURIComponent(projectSlug)}`,
          },
        ]
      : []),
    worldBible,
    { icon: Link2Off, label: "Unlinked names", href: `${base}/unlinked` },
    { icon: ListChecks, label: "Consistency", href: `${base}/consistency` },
    { icon: BookOpen, label: "Style Guide", href: `${base}/style-guide` },
    history,
  ];
}

/**
 * The sidebar's Tools entry: a menu beside the sidebar on a desktop, and a
 * list that opens in place on a phone, where the sidebar covers the page.
 */
export function SidebarTools({
  projectSlug,
  onNavigate,
}: {
  projectSlug: string;
  onNavigate: () => void;
}) {
  const pathname = useDecodedPathname();
  const { isMobile } = useSidebar();
  const tools = useTools(projectSlug);
  const isOpen = ({ href }: Tool) =>
    pathname === href || pathname.startsWith(`${href}/`);
  const toolOpen = tools.some(isOpen);

  if (isMobile) {
    return (
      <Collapsible defaultOpen={toolOpen} render={<SidebarMenuItem />}>
        <CollapsibleTrigger
          render={<SidebarMenuButton isActive={toolOpen} className="group" />}
        >
          <Wrench />
          Tools
          <ChevronRight
            aria-hidden
            className="ml-auto transition-transform group-data-panel-open:rotate-90"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {tools.map((tool) => (
              <SidebarMenuSubItem key={tool.href}>
                <SidebarMenuSubButton
                  isActive={isOpen(tool)}
                  aria-current={isOpen(tool) ? "page" : undefined}
                  render={<Link href={tool.href} onClick={onNavigate} />}
                >
                  <tool.icon />
                  {tool.label}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    );
  }

  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <SidebarMenuButton
              isActive={toolOpen}
              className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
            />
          }
        >
          <Wrench />
          Tools
          <ChevronRight aria-hidden className="ml-auto" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="right"
          align="end"
          sideOffset={12}
          className="w-52 p-1.5"
        >
          {tools.map((tool) => (
            <DropdownMenuItem
              key={tool.href}
              className="gap-2 px-2 py-1.5"
              aria-current={isOpen(tool) ? "page" : undefined}
              render={<Link href={tool.href} />}
            >
              <tool.icon />
              {tool.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  );
}
