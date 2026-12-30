import { PageContainer } from "@/components/page-container";
import { SettingsShell } from "@/components/settings/settings-shell";

/** What decides how the world is set up, and who is in it. */
export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PageContainer>
      <SettingsShell>{children}</SettingsShell>
    </PageContainer>
  );
}
