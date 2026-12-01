import type { Metadata } from "next";
import { DocsShell } from "@/components/docs/docs-shell";

export const metadata: Metadata = {
  title: { template: "%s · Loreum docs", default: "Documentation · Loreum" },
  description:
    "How to build, connect, share, and write in your Loreum world, including MCP setup for AI clients.",
};

export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DocsShell>{children}</DocsShell>;
}
