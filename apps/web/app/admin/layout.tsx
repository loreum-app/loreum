import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin · Loreum",
  robots: { index: false },
};

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
