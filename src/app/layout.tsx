import type { Metadata } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import { Toaster } from "sonner";
import { BrandProvider } from "@/components/shared/brand-context";
import { getPlatformBrand, getPlatformLockup } from "@/lib/platform/brand";
import { isClientSurface } from "@/lib/platform/client-surface";
import { NEUTRAL_ICON } from "@/lib/platform/neutral-icon";
import "./globals.css";

// Bundled in the repo (src/app/fonts, see its README) so a build never needs Google
// Fonts: remote font loading fails the whole build when a font download fails.
const geistSans = localFont({
  src: "./fonts/geist-latin-wght-normal.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin-wght-normal.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

const outfit = localFont({
  src: "./fonts/outfit-latin-wght-normal.woff2",
  variable: "--font-outfit",
  weight: "100 900",
});

const instrumentSerif = localFont({
  src: [
    { path: "./fonts/instrument-serif-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-serif",
});

export async function generateMetadata(): Promise<Metadata> {
  // Client surfaces (report links) set their own title and icon; nothing of the platform's here.
  if (await isClientSurface()) return { icons: { icon: NEUTRAL_ICON } };
  const brand = getPlatformBrand();
  return {
    title: brand.name,
    description: `${brand.name}: projects, clients and automations in one place`,
    icons: {
      icon: [
        { url: "/favicon.svg", type: "image/svg+xml" },
        { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      ],
      apple: "/apple-touch-icon.png",
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // On a client surface the brand sent to the page is blank (it would otherwise sit in the payload).
  const clientSurface = await isClientSurface();
  const { name, logoLightUrl, logoDarkUrl } = clientSurface
    ? { name: "", logoLightUrl: null, logoDarkUrl: null }
    : getPlatformBrand();
  const lockup = clientSurface ? null : getPlatformLockup();
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${instrumentSerif.variable} ${outfit.variable} antialiased`}
        suppressHydrationWarning
      >
        <BrandProvider brand={{ name, logoLightUrl, logoDarkUrl, lockup, houseName: "" }}>
          <Providers>{children}</Providers>
        </BrandProvider>
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
