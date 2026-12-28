"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useDecodedPathname } from "@/lib/use-route-params";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { confirmDiscard } from "@/lib/unsaved-changes";
import { SignalDot } from "@/components/signal-panel";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@loreum/ui/sidebar";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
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
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import type { BuiltInEntityType, ItemTypeWithCount } from "@loreum/types";
import { roleLabel, setupLabel, useMembership } from "@/lib/members";
import { useQuestsAvailable } from "@/lib/quests/use-quests-available";
import { QuestIcon } from "@/components/quests/icons";
import {
  EditEntityTypeDialog,
  type EditableEntityType,
} from "@/components/dialogs/edit-entity-type-dialog";
import {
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
  Printer,
  Check,
  X,
  Settings,
  History,
  ListChecks,
  Link2Off,
  BookOpen,
  MoreHorizontal,
  PackageOpen,
  Pencil,
  SlidersHorizontal,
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
  const [newTypeName, setNewTypeName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingType, setEditingType] = useState<ItemType | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);

  const [untypedCount, setUntypedCount] = useState(0);
  const [addTypeError, setAddTypeError] = useState<string | null>(null);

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

  const closeAddType = () => {
    setAddingType(false);
    setNewTypeName("");
    setAddTypeError(null);
  };

  const handleAddType = async () => {
    if (!newTypeName.trim() || submitting) return;
    setSubmitting(true);
    setAddTypeError(null);
    try {
      const created = await api<ItemTypeWithCount>(
        `/projects/${projectSlug}/entity-types`,
        {
          method: "POST",
          body: JSON.stringify({ name: newTypeName.trim() }),
        },
      );
      upsert(created);
      setNewTypeName("");
      setAddingType(false);
    } catch (err) {
      // Swallowing this left the input sitting there with no explanation.
      setAddTypeError(
        err instanceof ApiError ? err.message : "Could not create the type",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isActive = (href: string) => {
    const fullPath = `${basePath}/${href}`;
    return pathname === fullPath || pathname.startsWith(`${fullPath}/`);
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
      {/* The whole sidebar scrolls as one, from the world's name to Game setup. */}
      <SidebarContent>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link href={basePath} onClick={handleNavClick} />}
                className="h-auto flex-col items-start gap-1 py-2"
              >
                <span className="eyebrow flex items-center gap-2 text-muted-foreground">
                  <SignalDot />
                  World
                </span>
                <span className="w-full truncate font-display text-base font-semibold tracking-[-0.02em]">
                  {projectName}
                </span>
                {membership?.role === "PLAYER" && (
                  <span className="rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground">
                    {roleLabel(membership.world.kind, membership.role)}
                  </span>
                )}
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        {/* Entities group with collapsible */}
        <SidebarGroup>
          <Collapsible defaultOpen className="group/entities">
            <SidebarGroupLabel
              className="eyebrow"
              render={
                <CollapsibleTrigger className="flex w-full items-center justify-between" />
              }
            >
              Entities
              <ChevronRight className="h-3.5 w-3.5 transition-transform duration-200 group-data-open/entities:rotate-90" />
            </SidebarGroupLabel>
            <CollapsibleContent>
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
                    {addingType ? (
                      <div className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          <Input
                            value={newTypeName}
                            onChange={(e) => {
                              setNewTypeName(e.target.value);
                              setAddTypeError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleAddType();
                              if (e.key !== "Escape") return;
                              // Escape asks before dropping a typed name; the
                              // X button is the field's Cancel.
                              if (!newTypeName.trim()) closeAddType();
                              else
                                void confirmDiscard().then(
                                  (discard) => discard && closeAddType(),
                                );
                            }}
                            placeholder="Type name..."
                            className="h-7 text-sm"
                            autoFocus
                            disabled={submitting}
                            aria-invalid={addTypeError !== null}
                          />
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={handleAddType}
                            disabled={!newTypeName.trim() || submitting}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={closeAddType}
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        {addTypeError && (
                          <p
                            role="alert"
                            className="mt-1 text-xs text-destructive"
                          >
                            {addTypeError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <SidebarMenuButton onClick={() => setAddingType(true)}>
                        <Plus className="h-4 w-4" />
                        Add new type
                      </SidebarMenuButton>
                    )}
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
              .map((item) => {
                const fullPath = `${basePath}/${item.href}`;
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={
                        isActive(item.href) ||
                        (item.otherPages?.some(isActive) ?? false)
                      }
                      render={<Link href={fullPath} onClick={handleNavClick} />}
                    >
                      <item.icon className="h-4 w-4" />
                      {item.label}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
          </SidebarMenu>
        </SidebarGroup>
        {/* At the bottom while there is room, and after the rest otherwise. */}
        <SidebarFooter className="mt-auto">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={isActive("history")}
                render={
                  <Link href={`${basePath}/history`} onClick={handleNavClick} />
                }
              >
                <History className="h-4 w-4" />
                History
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={isActive("world-bible")}
                render={
                  <Link
                    href={`${basePath}/world-bible`}
                    onClick={handleNavClick}
                  />
                }
              >
                <Printer className="h-4 w-4" />
                World bible
              </SidebarMenuButton>
            </SidebarMenuItem>
            {!playerView && (
              <>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={isActive("unlinked")}
                    render={
                      <Link
                        href={`${basePath}/unlinked`}
                        onClick={handleNavClick}
                      />
                    }
                  >
                    <Link2Off className="h-4 w-4" />
                    Unlinked names
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={isActive("style-guide")}
                    render={
                      <Link
                        href={`${basePath}/style-guide`}
                        onClick={handleNavClick}
                      />
                    }
                  >
                    <BookOpen className="h-4 w-4" />
                    Style Guide
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={isActive("consistency")}
                    render={
                      <Link
                        href={`${basePath}/consistency`}
                        onClick={handleNavClick}
                      />
                    }
                  >
                    <ListChecks className="h-4 w-4" />
                    Consistency
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={isActive("settings")}
                    render={
                      <Link
                        href={`${basePath}/settings`}
                        onClick={handleNavClick}
                      />
                    }
                  >
                    <Settings className="h-4 w-4" />
                    Settings
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </>
            )}
            {membership && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={isActive("notes")}
                  render={
                    <Link href={`${basePath}/notes`} onClick={handleNavClick} />
                  }
                >
                  <NotebookPen className="h-4 w-4" />
                  Notes
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {membership && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={isActive("members")}
                  render={
                    <Link
                      href={`${basePath}/members`}
                      onClick={handleNavClick}
                    />
                  }
                >
                  <Users className="h-4 w-4" />
                  Members
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {membership && !playerView && (
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={isActive("setup")}
                  render={
                    <Link href={`${basePath}/setup`} onClick={handleNavClick} />
                  }
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  {setupLabel(project.kind)}
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
          </SidebarMenu>
        </SidebarFooter>
      </SidebarContent>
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
