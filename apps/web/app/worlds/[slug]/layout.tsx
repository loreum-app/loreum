"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import {
  Users,
  MapPin,
  Building2,
  Network,
  Clock,
  ScrollText,
  Map,
} from "lucide-react";

interface WikiProject {
  id: string;
  name: string;
  slug: string;
  description: string | null;
}

type LoadState =
  | { status: "loading" }
  | { status: "ready"; project: WikiProject }
  | { status: "not-found" }
  | { status: "error"; message: string };

const navItems = [
  { icon: Users, label: "Characters", href: "entities?type=CHARACTER" },
  { icon: MapPin, label: "Locations", href: "entities?type=LOCATION" },
  {
    icon: Building2,
    label: "Organizations",
    href: "entities?type=ORGANIZATION",
  },
  { icon: Network, label: "Relationships", href: "relationships" },
  { icon: Clock, label: "Timeline", href: "timeline" },
  { icon: ScrollText, label: "Lore", href: "lore" },
  { icon: Map, label: "Storyboard", href: "storyboard" },
];

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-4 text-center">
      {children}
    </div>
  );
}

export default function WikiLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams<{ slug: string }>();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    api<WikiProject>(`/worlds/${params.slug}`)
      .then((project) => {
        if (!stale) setState({ status: "ready", project });
      })
      .catch((err: unknown) => {
        if (stale) return;
        if (err instanceof ApiError && err.status === 404) {
          setState({ status: "not-found" });
        } else {
          setState({
            status: "error",
            message:
              err instanceof ApiError
                ? err.message
                : "The world couldn't be loaded.",
          });
        }
      });
    return () => {
      stale = true;
    };
  }, [params.slug, attempt]);

  if (state.status === "loading") {
    return (
      <Centered>
        <p className="text-muted-foreground">Loading...</p>
      </Centered>
    );
  }

  if (state.status === "not-found") {
    return (
      <Centered>
        <h1 className="text-2xl tracking-[-0.03em]">World not found</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          This world doesn&apos;t exist, or its owner hasn&apos;t made it
          public.
        </p>
        <Link
          href="/worlds"
          className="text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
        >
          Explore public worlds
        </Link>
      </Centered>
    );
  }

  if (state.status === "error") {
    return (
      <Centered>
        <h1 className="text-2xl tracking-[-0.03em]">
          Couldn&apos;t load this world
        </h1>
        <p role="alert" className="max-w-sm text-sm text-muted-foreground">
          {state.message}
        </p>
        <button
          type="button"
          onClick={() => {
            setState({ status: "loading" });
            setAttempt((n) => n + 1);
          }}
          className="text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
        >
          Try again
        </button>
      </Centered>
    );
  }

  const { project } = state;

  return (
    <div className="min-h-[calc(100svh-3.5rem)]">
      <header className="border-b">
        <div className="mx-auto max-w-6xl px-4 py-6">
          <Link href={`/worlds/${params.slug}`}>
            <h1 className="text-2xl font-bold">{project.name}</h1>
          </Link>
          {project.description && (
            <p className="mt-1 text-muted-foreground">{project.description}</p>
          )}
        </div>
        <nav className="mx-auto max-w-6xl px-4">
          <div className="flex gap-1 overflow-x-auto pb-px">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={`/worlds/${params.slug}/${item.href}`}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-t-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <item.icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            ))}
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
      <footer className="border-t py-6 text-center">
        <Link
          href="/"
          className="text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          Powered by <span className="font-medium">Loreum</span>, the free
          worldbuilding platform
        </Link>
      </footer>
    </div>
  );
}
