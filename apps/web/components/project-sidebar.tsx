"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useDecodedPathname } from "@/lib/use-route-params";
import Link from "next/link";
import { api } from "@/lib/api";
import { usePageParent } from "@/lib/breadcrumb-labels";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@loreum/ui/sidebar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { SidebarTools } from "@/components/sidebar-tools";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import type { BuiltInEntityType, ItemTypeWithCount } from "@loreum/types";
import { roleLabel, useMembership } from "@/lib/members";
import { useQuestsAvailable } from "@/lib/quests/use-quests-available";
import { QuestIcon } from "@/components/quests/icons";
import { AddEntityTypeDialog } from "@/components/dialogs/add-entity-type-dialog";
import {
  EditEntityTypeDialog,
  type EditableEntityType,
} from "@/components/dialogs/edit-entity-type-dialog";
import {
  House,
  Users,
  MapPin,
  Building2,
  Network,
  Clock,
  ScrollText,
  Map,
  MapPinned,
  ChevronRight,
  Plus,
  Settings,
  MoreHorizontal,
  PackageOpen,
  Pencil,
  Trash2,
  NotebookPen,
  type LucideIcon,
} from "lucide-react";

/** A built-in type's icon, in the color chosen for it like a custom type's. */
function BuiltInTypeIcon({
  icon: Icon,
  color,
}: {
  icon: LucideIcon;
  color: string | null;
}) {
  return (
    <Icon
      aria-hidden
      className="h-4 w-4"
      style={color ? { color } : undefined}
    />
  );
}

/** One of the sidebar's links to a page of the world. */
function PageLink({
  icon: Icon,
  label,
  href,
  active,
  onNavigate,
}: {
  icon: LucideIcon;
  label: string;
  href: string;
  active: boolean;
  onNavigate: () => void;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        aria-current={active ? "page" : undefined}
        render={<Link href={href} onClick={onNavigate} />}
      >
        <Icon className="h-4 w-4" />
        {label}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

interface ProjectSidebarProps {
  projectSlug: string;
  projectName: string;
}

type ItemType = EditableEntityType;

const builtInTypes: {
  type: BuiltInEntityType;
  icon: LucideIcon;
  label: string;
  href: string;
}[] = [
  {
    type: "CHARACTER",
    icon: Users,
    label: "Characters",
    href: "entities/characters",
  },
  {
    type: "LOCATION",
    icon: MapPin,
    label: "Locations",
    href: "entities/locations",
  },
  {
    type: "ORGANIZATION",
    icon: Building2,
    label: "Organizations",
    href: "entities/organizations",
  },
];

/**
 * `story`: players have the section only while the world lets them see its
 * storyboard. `quests`: only some worlds have the section (see useQuestsAvailable). `otherPages`: pages of the
 * section that aren't under its address, where a quest's slug could be theirs.
 */
const otherNav = [
  { icon: Network, label: "Relationships", href: "relationships" },
  { icon: Clock, label: "Timeline", href: "timeline" },
  { icon: MapPinned, label: "Maps", href: "maps" },
  { icon: ScrollText, label: "Lore", href: "lore" },
  { icon: Map, label: "Storyboard", href: "storyboard", story: true },
  {
    icon: QuestIcon,
    label: "Quests",
    href: "quests",
    quests: true,
    otherPages: ["story-facts", "story-checker", "script-sheets"],
  },
];

export function ProjectSidebar({
  projectSlug,
  projectName,
}: ProjectSidebarProps) {
  const pathname = useDecodedPathname();
  const router = useRouter();
  const readOnly = useWorldReadOnly();
  const membership = useMembership();
  const { project } = useProject();
  // A player, or an author viewing the world as one, sees only the sections
  // the API lets players read.
  const playerView = membership?.role === "PLAYER";
  const hasQuests = useQuestsAvailable(projectSlug, project.kind);
  const basePath = `/projects/${projectSlug}`;
  const { isMobile, setOpenMobile } = useSidebar();

  const { types, upsert, remove } = useCustomTypes();
  const { colors: builtInColors } = useBuiltInTypeColors();
  const itemTypes = types ?? [];
  const [addingType, setAddingType] = useState(false);
  const [editingType, setEditingType] = useState<ItemType | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);

  const [untypedCount, setUntypedCount] = useState(0);

  // Items with no custom type belong to no type's page, so the sidebar offers
  // a way in whenever any exist.
  useEffect(() => {
    api<unknown[]>(`/projects/${projectSlug}/entities?type=ITEM&itemType=none`)
      .then((items) => setUntypedCount(items.length))
      .catch(() => setUntypedCount(0));
  }, [projectSlug, pathname]);

  const handleNavClick = () => {
    if (isMobile) setOpenMobile(false);
  };

  const pageParent = usePageParent();
  const isActive = (href: string) => {
    const fullPath = `${basePath}/${href}`;
    const page = pageParent ?? pathname;
    return page === fullPath || page.startsWith(`${fullPath}/`);
  };

  const openEdit = (type: ItemType, confirmDelete = false) => {
    setEditingType(type);
    setPendingDelete(confirmDelete);
    setEditOpen(true);
  };

  const handleTypeUpdated = (
    previousSlug: string,
    updated: ItemTypeWithCount,
  ) => {
    upsert(updated, previousSlug);
    const oldPath = `${basePath}/entities/${previousSlug}`;
    if (updated.slug !== previousSlug && pathname.startsWith(oldPath)) {
      router.replace(
        pathname.replace(oldPath, `${basePath}/entities/${updated.slug}`),
      );
    }
  };

  const handleTypeDeleted = (slug: string) => {
    remove(slug);
    if (isActive(`entities/${slug}`)) router.replace(basePath);
  };

  // The primitive pins the sidebar to the whole viewport (inset-y-0 h-svh).
  // Here it sits below the site app bar (h-14), so it is nudged down and
  // shortened to match the workspace shell.
  return (
    <Sidebar className="top-14 h-[calc(100svh-3.5rem)]">
      {/* The collapse control lives in the workspace header, which stays put
          while content scrolls; a second one here was just a spare bar. */}
      {/* The whole sidebar scrolls as one, from the world's name to Settings. */}
      <SidebarContent>
        <SidebarHeader>
          <div className="px-2 pt-1 pb-1.5">
            <p className="truncate font-display text-base font-semibold tracking-[-0.02em]">
              {projectName}
            </p>
            {membership?.role === "PLAYER" && (
              <span className="mt-1 inline-block rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground">
                {roleLabel(membership.world.kind, membership.role)}
              </span>
            )}
          </div>
          <SidebarMenu>
            <PageLink
              icon={House}
              label="Dashboard"
              href={basePath}
              active={pathname === basePath}
              onNavigate={handleNavClick}
            />
          </SidebarMenu>
        </SidebarHeader>
        {/* Entities group with collapsible */}
        <SidebarGroup>
          <Collapsible defaultOpen className="group/entities">
            <SidebarGroupLabel
              className="eyebrow w-fit hover:text-sidebar-foreground aria-[current=page]:text-sidebar-foreground"
              aria-current={
                pathname === `${basePath}/entities` ? "page" : undefined
              }
              render={
                <Link href={`${basePath}/entities`} onClick={handleNavClick} />
              }
            >
              Entities
            </SidebarGroupLabel>
            <SidebarGroupAction
              aria-label="Entity types"
              render={<CollapsibleTrigger />}
            >
              <ChevronRight className="transition-transform duration-200 group-data-open/entities:rotate-90" />
            </SidebarGroupAction>
            {/* The padding leaves room for focus rings. */}
            <CollapsibleContent className="-m-1 p-1">
              <SidebarMenu>
                {builtInTypes.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={isActive(item.href)}
                      render={
                        <Link
                          href={`${basePath}/${item.href}`}
                          onClick={handleNavClick}
                        />
                      }
                    >
                      <BuiltInTypeIcon
                        icon={item.icon}
                        color={builtInColors?.[item.type] ?? null}
                      />
                      {item.label}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
                {itemTypes.map((it) => (
                  <SidebarMenuItem key={it.id}>
                    <SidebarMenuButton
                      isActive={isActive(`entities/${it.slug}`)}
                      render={
                        <Link
                          href={`${basePath}/entities/${it.slug}`}
                          onClick={handleNavClick}
                        />
                      }
                    >
                      <EntityTypeIcon icon={it.icon} color={it.color} />
                      {it.name}
                    </SidebarMenuButton>
                    {!readOnly && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <SidebarMenuAction
                              showOnHover
                              aria-label={`${it.name} options`}
                            />
                          }
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-40">
                          <DropdownMenuItem onClick={() => openEdit(it)}>
                            <Pencil className="h-4 w-4" />
                            Rename or edit
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => openEdit(it, true)}
                          >
                            <Trash2 className="h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </SidebarMenuItem>
                ))}
                {untypedCount > 0 && (
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      isActive={isActive("entities/items")}
                      render={
                        <Link
                          href={`${basePath}/entities/items`}
                          onClick={handleNavClick}
                        />
                      }
                    >
                      <PackageOpen className="h-4 w-4" />
                      Untyped items
                      <span className="ml-auto text-xs text-muted-foreground">
                        {untypedCount}
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {!readOnly && (
                  <SidebarMenuItem>
                    <SidebarMenuButton onClick={() => setAddingType(true)}>
                      <Plus className="h-4 w-4" />
                      Add new type
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </CollapsibleContent>
          </Collapsible>
        </SidebarGroup>

        {/* Other nav */}
        <SidebarGroup>
          <SidebarGroupLabel className="eyebrow">World</SidebarGroupLabel>
          <SidebarMenu>
            {otherNav
              .filter(
                (item) =>
                  !(
                    playerView &&
                    item.story &&
                    !project.playersSeeStoryboard
                  ) &&
                  (hasQuests || !item.quests),
              )
              .map((item) => (
                <PageLink
                  key={item.href}
                  icon={item.icon}
                  label={item.label}
                  href={`${basePath}/${item.href}`}
                  active={
                    isActive(item.href) ||
                    (item.otherPages?.some(isActive) ?? false)
                  }
                  onNavigate={handleNavClick}
                />
              ))}
          </SidebarMenu>
        </SidebarGroup>
        {/* At the bottom while there is room, and after the rest otherwise. */}
        <SidebarFooter className="mt-auto">
          <SidebarMenu>
            {membership && (
              <PageLink
                icon={NotebookPen}
                label="Notes"
                href={`${basePath}/notes`}
                active={isActive("notes")}
                onNavigate={handleNavClick}
              />
            )}
            <SidebarTools
              projectSlug={projectSlug}
              onNavigate={handleNavClick}
            />
            {/* Players have no Settings to find the members under. */}
            {playerView ? (
              <PageLink
                icon={Users}
                label="Members"
                href={`${basePath}/members`}
                active={isActive("members")}
                onNavigate={handleNavClick}
              />
            ) : (
              <PageLink
                icon={Settings}
                label="Settings"
                href={`${basePath}/settings`}
                active={["settings", "members", "setup", "fields"].some(
                  isActive,
                )}
                onNavigate={handleNavClick}
              />
            )}
          </SidebarMenu>
        </SidebarFooter>
      </SidebarContent>
      <AddEntityTypeDialog
        open={addingType}
        onOpenChange={setAddingType}
        projectSlug={projectSlug}
        hasQuests={hasQuests}
        onNavigate={handleNavClick}
      />
      <EditEntityTypeDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        projectSlug={projectSlug}
        entityType={editingType}
        otherTypes={itemTypes.filter((t) => t.id !== editingType?.id)}
        startWithDelete={pendingDelete}
        hasQuests={hasQuests}
        onUpdated={handleTypeUpdated}
        onDeleted={handleTypeDeleted}
      />
    </Sidebar>
  );
}
