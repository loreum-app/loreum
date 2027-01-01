import { PageContainer } from "@/components/page-container";

/** Forms and text to read. */
export default function NarrowLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PageContainer width="narrow">{children}</PageContainer>;
}
