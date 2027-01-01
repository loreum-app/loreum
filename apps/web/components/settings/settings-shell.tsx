"use client";

import Link from "next/link";
import { setupLabel, useMembership, useWorldAccess } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { useDecodedPathname } from "@/lib/use-route-params";

/**
 * The title and side menu that the world's settings pages share. A player, or
 * an author viewing the world as one, has no settings: they get the page
 * alone, which for them is Members.
 */
export function SettingsShell({ children }: { children: React.ReactNode }) {
  const membership = useMembership();
  if (membership?.role === "PLAYER") return children;
  return (
    <>
      <h1 className="mb-5">Settings</h1>
      <div className="gap-8 xl:grid xl:grid-cols-[13rem_minmax(0,1fr)]">
        <SettingsMenu hasMembers={membership !== null} />
        <div className="min-w-0">{children}</div>
      </div>
    </>
  );
}

function SettingsMenu({ hasMembers }: { hasMembers: boolean }) {
  const { project } = useProject();
  const { isAdmin, readOnly } = useWorldAccess();
  const pathname = useDecodedPathname();
  const base = `/projects/${project.slug}`;

  const pages = [
    { label: "General", href: `${base}/settings` },
    // The API hides the members routes while collaboration is off.
    ...(hasMembers
      ? [
          { label: "Members", href: `${base}/members` },
          { label: setupLabel(project.kind), href: `${base}/setup` },
        ]
      : []),
    { label: "Custom fields", href: `${base}/fields` },
    // A read-only member can't make keys or connections.
    ...(readOnly
      ? []
      : [
          {
            label: "Connect AI and API keys",
            href: `${base}/settings/connect`,
          },
        ]),
    ...(isAdmin ? [{ label: "Export", href: `${base}/settings/export` }] : []),
  ];

  return (
    <nav aria-label="Settings" className="mb-8 xl:mb-0">
      <ul className="grid grid-cols-2 gap-0.5 sm:grid-cols-3 xl:grid-cols-1">
        {pages.map(({ label, href }) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={pathname === href ? "page" : undefined}
              className="flex h-full items-center rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium"
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
