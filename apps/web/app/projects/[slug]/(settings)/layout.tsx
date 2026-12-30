import { PageContainer } from "@/components/page-container";

/** What decides how the world is set up, and who is in it. */
export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <PageContainer>{children}</PageContainer>;
}
