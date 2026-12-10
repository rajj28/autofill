import type { Metadata, Viewport } from "next";
import { APP_NAME } from "@/lib/brand";
import { env } from "@/lib/env";
import "./globals.css";

const description = "Finds the work you have already published and adds it to your own portfolio site.";

export const metadata: Metadata = {
  metadataBase: new URL(env.APP_URL),
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description,
  openGraph: { title: APP_NAME, description, type: "website" },
};

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
