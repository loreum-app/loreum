import { PageContainer } from "@/components/page-container";

/** Lists and records. */
export default function StandardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PageContainer>{children}</PageContainer>;
}
