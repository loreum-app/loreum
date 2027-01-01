"use client";

import { useDecodedPathname } from "@/lib/use-route-params";
import Link from "next/link";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@loreum/ui/breadcrumb";
import { cn } from "@/lib/utils";
import { useBreadcrumbLabels, usePageParent } from "@/lib/breadcrumb-labels";
import { useCustomTypes } from "@/lib/custom-types-context";
import { setupLabel, useMembership } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { useDocumentTitle } from "@/lib/use-document-title";

const labelMap: Record<string, string> = {
  "entity-types": "Entity Types",
  entities: "Entities",
  fields: "Custom fields",
  relationships: "Relationships",
  family: "Family tree",
  timeline: "Timeline",
  maps: "Maps",
  lore: "Lore",
  storyboard: "Storyboard",
  structures: "Plot structures",
  "new-plotline": "New plotline",
  grid: "Story grid",
  quests: "Quests",
  search: "Search",
  "story-facts": "Story facts",
  "story-checker": "Story checker",
  "script-sheets": "Voice and translation",
  chart: "Skill and tech trees",
  tags: "Tags",
  "world-bible": "World bible",
  consistency: "Consistency",
  unlinked: "Unlinked names",
  connect: "Connect AI and API keys",
};

/** Pages of the settings menu whose addresses aren't under /settings. */
const SETTINGS_PAGES = new Set(["members", "setup", "fields"]);

/** A readable label from a URL segment, for pages that register no name. */
function fromSlug(segment: string) {
  return segment.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

interface Crumb {
  segment: string;
  href: string;
  label: string;
}

/**
 * The browser title: the page, the list or work it belongs to, then the
 * world, such as "Monster · Creatures · Saltmere". A type's own list leaves
 * out "Entities", which says nothing the type's name doesn't.
 */
function pageTitle(crumbs: Crumb[], projectName: string) {
  const page = crumbs.at(-1);
  if (!page) return `${projectName} · Loreum`;
  const parent = crumbs.at(-2);
  return [
    page.label,
    ...(parent && parent.segment !== "entities" ? [parent.label] : []),
    projectName,
  ].join(" · ");
}

interface ProjectBreadcrumbsProps {
  projectName: string;
  projectSlug: string;
}

/**
 * The trail from the project to the current page. Record pages register
 * their record's name (useBreadcrumbLabel); custom type segments use the
 * type's name. On phones only the parent and the current page show, on one
 * line. The browser title is made from the same names.
 */
export function ProjectBreadcrumbs({
  projectName,
  projectSlug,
}: ProjectBreadcrumbsProps) {
  const pathname = useDecodedPathname();
  const labels = useBreadcrumbLabels();
  const parent = usePageParent();
  const { types } = useCustomTypes();
  const { project } = useProject();
  // Players open Members by itself, without the settings around it.
  const hasSettings = useMembership()?.role !== "PLAYER";
  const basePath = `/projects/${projectSlug}`;

  // Get path segments after /projects/[slug]/
  const rest = (parent ?? pathname).slice(basePath.length).replace(/^\//, "");
  const segments = rest ? rest.split("/") : [];

  const labelFor = (segment: string, index: number, href: string) => {
    if (labels[href]) return labels[href];
    if (labelMap[segment]) return labelMap[segment];
    if (index === 0 && segment === "setup") return setupLabel(project.kind);
    if (
      index === 1 &&
      (segments[0] === "entities" || segments[0] === "fields")
    ) {
      const type = types?.find((t) => t.slug === segment);
      if (type) return type.name;
    }
    return fromSlug(segment);
  };

  const crumbs: Crumb[] = segments
    .map((segment, i) => {
      const href = `${basePath}/${segments.slice(0, i + 1).join("/")}`;
      return { segment, href, label: labelFor(segment, i, href) };
    })
    // A work's scenes are listed on the work's own page, so
    // /works/<work>/scenes has no page to link to.
    .filter((_, i) => !(segments[1] === "works" && i === 3 && segments[4]))
    // Conversations are listed on the quests page.
    .filter(
      (_, i) =>
        !(
          segments[0] === "quests" &&
          segments[1] === "conversations" &&
          i === 1
        ),
    )
    // Restores of the world are started from the history page.
    .filter((_, i) => !(segments[0] === "history" && i === 1 && segments[2]));
  if (hasSettings && segments[0] && SETTINGS_PAGES.has(segments[0])) {
    crumbs.unshift({
      segment: "settings",
      href: `${basePath}/settings`,
      label: "Settings",
    });
  }

  if (parent) {
    const segment = pathname.split("/").at(-1)!;
    crumbs.push({
      segment,
      href: pathname,
      label: labelFor(segment, crumbs.length, pathname),
    });
  }

  useDocumentTitle(pageTitle(crumbs, projectName));

  // Phones keep the last two crumbs; the project root counts as one.
  const crumbCount = crumbs.length + 1;
  const hiddenOnPhone = (position: number) => position < crumbCount - 2;

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem
          className={cn("min-w-0", hiddenOnPhone(0) && "max-md:hidden")}
        >
          {crumbs.length > 0 ? (
            <BreadcrumbLink
              render={<Link href={basePath} />}
              className="truncate"
            >
              {projectName}
            </BreadcrumbLink>
          ) : (
            <BreadcrumbPage className="truncate">{projectName}</BreadcrumbPage>
          )}
        </BreadcrumbItem>

        {crumbs.map(({ href, label }, i) => {
          const isLast = i === crumbs.length - 1;
          const hidden = hiddenOnPhone(i + 1);

          return (
            <span key={href} className="contents">
              <BreadcrumbSeparator
                className={cn(
                  // The separator before the first visible crumb on phones.
                  (hidden || hiddenOnPhone(i)) && "max-md:hidden",
                )}
              />
              <BreadcrumbItem
                className={cn("min-w-0", hidden && "max-md:hidden")}
              >
                {isLast ? (
                  <BreadcrumbPage className="truncate">{label}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink
                    render={<Link href={href} />}
                    className="truncate"
                  >
                    {label}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </span>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
