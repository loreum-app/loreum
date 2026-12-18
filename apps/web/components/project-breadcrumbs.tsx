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
import { useBreadcrumbLabels } from "@/lib/breadcrumb-labels";
import { useCustomTypes } from "@/lib/custom-types-context";

const labelMap: Record<string, string> = {
  "entity-types": "Entity Types",
  entities: "Entities",
  fields: "Fields and sheets",
  relationships: "Relationships",
  timeline: "Timeline",
  maps: "Maps",
  lore: "Lore",
  storyboard: "Storyboard",
  tags: "Tags",
};

/** A readable label from a URL segment, for pages that register no name. */
function fromSlug(segment: string) {
  return segment.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

interface ProjectBreadcrumbsProps {
  projectName: string;
  projectSlug: string;
}

/**
 * The trail from the project to the current page. Record pages register
 * their record's name (useBreadcrumbLabel); custom type segments use the
 * type's name. On phones only the parent and the current page show, on one
 * line.
 */
export function ProjectBreadcrumbs({
  projectName,
  projectSlug,
}: ProjectBreadcrumbsProps) {
  const pathname = useDecodedPathname();
  const labels = useBreadcrumbLabels();
  const { types } = useCustomTypes();
  const basePath = `/projects/${projectSlug}`;

  // Get path segments after /projects/[slug]/
  const rest = pathname.slice(basePath.length).replace(/^\//, "");
  const segments = rest ? rest.split("/") : [];

  const labelFor = (segment: string, index: number, href: string) => {
    if (labels[href]) return labels[href];
    if (labelMap[segment]) return labelMap[segment];
    if (
      index === 1 &&
      (segments[0] === "entities" || segments[0] === "fields")
    ) {
      const type = types?.find((t) => t.slug === segment);
      if (type) return type.name;
    }
    return fromSlug(segment);
  };

  // Phones keep the last two crumbs; the project root counts as one.
  const crumbCount = segments.length + 1;
  const hiddenOnPhone = (position: number) => position < crumbCount - 2;

  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem
          className={cn("min-w-0", hiddenOnPhone(0) && "max-md:hidden")}
        >
          {segments.length > 0 ? (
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

        {segments.map((segment, i) => {
          const href = `${basePath}/${segments.slice(0, i + 1).join("/")}`;
          const isLast = i === segments.length - 1;
          const label = labelFor(segment, i, href);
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
