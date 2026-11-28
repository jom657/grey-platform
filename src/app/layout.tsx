import type { Metadata } from "next";
import localFont from "next/font/local";
import { Providers } from "@/components/providers";
import { Toaster } from "sonner";
import { BrandProvider } from "@/components/shared/brand-context";
import { getPlatformBrand, houseBrandName } from "@/lib/platform/brand";
import "./globals.css";

// Bundled in the repo (src/app/fonts, see its README) so a build never needs Google
// Fonts: next/font/google fails the whole build when a font download fails.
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

const plusJakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans-latin-wght-normal.woff2",
  variable: "--font-brand",
  weight: "400 800",
});

const instrumentSerif = localFont({
  src: [
    { path: "./fonts/instrument-serif-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-serif",
});

export function generateMetadata(): Metadata {
  const brand = getPlatformBrand();
  return {
    title: brand.name,
    description: `${brand.name}: projects, clients and automations in one place`,
    icons: {
      icon: [
        { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
        { url: "/favicon-64.png", sizes: "64x64", type: "image/png" },
      ],
      apple: "/favicon-64.png",
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { name, logoLightUrl, logoDarkUrl } = getPlatformBrand();
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${instrumentSerif.variable} ${plusJakartaSans.variable} antialiased`}
        suppressHydrationWarning
      >
        <BrandProvider brand={{ name, logoLightUrl, logoDarkUrl, houseName: houseBrandName() }}>
          <Providers>{children}</Providers>
        </BrandProvider>
        <Toaster richColors position="top-right" />
      </body>
    </html>
  );
}
