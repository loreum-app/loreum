import type { Metadata } from "next";
import { AuthProvider } from "@/lib/auth-context";
import { AppBar } from "@/components/app-bar";
import { SiteChrome } from "@/components/site-chrome";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { SignOutDialog } from "@/components/sign-out-dialog";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Loreum",
  description: "Structured worldbuilding for AI-assisted writing",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={fontVariables} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var d;try{var t=localStorage.getItem("loreum-theme");d=t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches)}catch(e){d=matchMedia("(prefers-color-scheme: dark)").matches}var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light"})()`,
          }}
        />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <AuthProvider>
          <AppBar />
          {/* Fills the viewport below the 3.5rem app bar, so full-height pages end flush with the footer. */}
          <main className="min-h-[calc(100svh-3.5rem)]">{children}</main>
          <SiteChrome />
          <UnsavedChangesDialog />
          <SignOutDialog />
        </AuthProvider>
      </body>
    </html>
  );
}
