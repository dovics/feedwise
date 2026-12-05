import { createNavigation } from 'next-intl/navigation';

export const locales = ['en', 'zh'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'en';

/** Narrows an untrusted string (cookie, header) to a supported locale. */
export function isLocale(value: string | null | undefined): value is Locale {
  return value != null && (locales as readonly string[]).includes(value);
}

// Keep Link for internal navigation (without locale prefix)
export const { Link } = createNavigation({
  locales,
  defaultLocale,
  localePrefix: 'never'
});
