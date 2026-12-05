import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';
import { defaultLocale, isLocale } from './navigation';

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;

  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get('locale')?.value;

  if (isLocale(cookieLocale)) {
    locale = cookieLocale;
  }

  if (!isLocale(locale)) {
    locale = defaultLocale;
  }

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default
  };
});
