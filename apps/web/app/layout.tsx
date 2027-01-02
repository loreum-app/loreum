import type { Metadata } from "next";
import { headers } from "next/headers";
import { SITE_URL } from "@/lib/site";
import { NONCE_HEADER } from "@/lib/content-security-policy";
import { CspNonceProvider } from "@/lib/csp-nonce";
import { AuthProvider } from "@/lib/auth-context";
import { AppBar } from "@/components/app-bar";
import { SiteChrome } from "@/components/site-chrome";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { SignOutDialog } from "@/components/sign-out-dialog";
import { EmailVerificationGate } from "@/components/email-verification-gate";
import { THEME_BOOT_SCRIPT } from "@/lib/themes/boot-script";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  // Resolves the relative canonical and preview addresses pages give.
  metadataBase: new URL(SITE_URL),
  title: "Loreum",
  description: "Structured worldbuilding for AI-assisted writing",
};

/**
 * Reading the nonce renders every page for its request: the browser runs only
 * scripts that carry the nonce sent with the page (see proxy.ts), which a page
 * built ahead of time can't have.
 */
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        {/* Browsers hide a nonce from scripts, so hydration can't compare it. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }}
        />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <CspNonceProvider value={nonce}>
          <AuthProvider>
            <EmailVerificationGate />
            <AppBar />
            {/* Fills the viewport below the 3.5rem app bar, so full-height pages end flush with the footer. */}
            <main className="min-h-[calc(100svh-3.5rem)]">{children}</main>
            <SiteChrome />
            <UnsavedChangesDialog />
            <SignOutDialog />
          </AuthProvider>
        </CspNonceProvider>
      </body>
    </html>
  );
}
