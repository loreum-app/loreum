import type { Metadata } from "next";
import { UnsubscribePage } from "@/components/notifications/unsubscribe-page";

export const metadata: Metadata = {
  title: "Turn off emails · Loreum",
  robots: { index: false, follow: false },
  // The address is the credential, so no other site is told it.
  referrer: "no-referrer",
};

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <UnsubscribePage token={token} />;
}
