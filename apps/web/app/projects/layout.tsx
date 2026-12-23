import type { Metadata } from "next";

export const metadata: Metadata = { title: "Your worlds · Loreum" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
