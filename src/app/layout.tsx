import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { Metadata, Viewport } from "next";
import "./globals.css";
import AuthProvider from "@/components/AuthProvider";
import { RootProviders } from "@/components/RootProviders";
import { notFound } from "next/navigation";
import { locales, defaultLocale, type Locale, isLocale } from '@/i18n/navigation';

export const metadata: Metadata = {
  title: "FeedWise - RSS Reader",
  description: "Simple RSS reader application",
  applicationName: "FeedWise",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    // iOS does not read the manifest's icons when adding to the home screen.
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

/**
 * `viewportFit: "cover"` is what makes `env(safe-area-inset-*)` resolve to
 * anything other than 0 — the reader and the fixed top bars depend on it to
 * stay clear of the notch and the home indicator in a standalone launch.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#282828",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get('locale')?.value;
  let locale: Locale = defaultLocale;

  if (isLocale(cookieLocale)) {
    locale = cookieLocale;
  }

  if (!locales.includes(locale)) {
    notFound();
  }

  const messages = await getMessages();

  return (
    <html lang={locale} suppressHydrationWarning>
      <body className="antialiased">
        <AuthProvider>
          <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Shanghai">
            <RootProviders>
              {children}
            </RootProviders>
          </NextIntlClientProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
