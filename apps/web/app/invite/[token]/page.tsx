import type { Metadata } from "next";
import { InvitePage } from "@/components/members/invite-page";

export const metadata: Metadata = {
  title: "Invitation · Loreum",
  robots: { index: false, follow: false },
};

export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <InvitePage token={token} />;
}
