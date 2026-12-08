import "@fontsource-variable/onest";
import "../globals.css";
import type { Metadata, Viewport } from "next";
import { ViewTransition } from "react";
import { notFound } from "next/navigation";
import { cityName as localizedCityName, getDictionary, isLocale, localeTags, locales, type Locale } from "@/lib/i18n";
import { getCategoryTree } from "@/server/catalog";
import { getPharmacies, getSelectedPharmacy, hasStaleSelection } from "@/server/pharmacies";
import { getSettings } from "@/server/settings";
import { env } from "@/server/env";
import { prisma } from "@/server/db";
import { getStorefrontState } from "@/server/storefront";
import { geocoderProvider, suggestionsAvailable } from "@/server/geocode";
import { SiteProvider, type PickerPharmacy } from "@/components/site/SiteProvider";
import { Header } from "@/components/site/Header";
import { Footer } from "@/components/site/Footer";
import { MobileBottomNav } from "@/components/site/HeaderParts";
import { Icon } from "@/components/icons";
import { LowVisionInit } from "@/components/site/LowVisionInit";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: LayoutProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const t = getDictionary(locale);
  return {
    metadataBase: new URL(env.appUrl),
    title: { default: t.meta.defaultTitle, template: `%s — SALAMAT` },
    description: t.meta.defaultDescription,
    applicationName: "SALAMAT",
    robots: env.allowIndexing ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      type: "website",
      siteName: t.meta.siteName,
      locale: localeTags[locale].replace("-", "_"),
      images: [{ url: "/brand/og-image.png", width: 1200, height: 630, alt: "SALAMAT" }],
    },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#007a3d",
  width: "device-width",
  initialScale: 1,
};

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({ children, params }: LayoutProps<"/[locale]">) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = getDictionary(locale);
  const [tree, pharmacies, selected, stale, settings, city, store] = await Promise.all([
    getCategoryTree(locale),
    getPharmacies(locale),
    getSelectedPharmacy(locale),
    hasStaleSelection(locale),
    getSettings(),
    prisma.city.findFirst({ where: { isActive: true }, orderBy: { sortOrder: "asc" } }),
    getStorefrontState(),
  ]);
  const toPicker = (p: (typeof pharmacies)[number]): PickerPharmacy => ({
    id: p.id,
    slug: p.slug,
    address: p.address,
    phones: p.phones,
    open: p.openStatus ? p.openStatus.open : null,
    acceptsOrders: p.acceptsOrders,
    city: p.city,
    lat: p.latitude,
    lng: p.longitude,
    href: `/pharmacies/${p.slug}`,
  });
  // Navigation lists only sections that contain products; with no category data the catalogue is one list.
  const categories = tree.roots
    .filter((c) => store.categoryIdsWithProducts.has(c.id))
    .map((c) => ({
      slug: c.slug,
      name: c.name,
      iconKey: c.iconKey,
      children: c.children.filter((x) => store.categoryIdsWithProducts.has(x.id)).map((x) => ({ slug: x.slug, name: x.name })),
    }));
  const cityName = city ? localizedCityName(locale, city.slug, city.nameRu, city.nameKk) : t.header.cityAstana;

  return (
    <html lang={localeTags[locale]} className="h-full" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body className="flex min-h-full flex-col">
        <LowVisionInit />
        <a href="#main" className="sr-only z-[100] rounded-md bg-brand-700 px-4 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
          {t.common.skipToContent}
        </a>
        <SiteProvider
          locale={locale}
          t={t}
          pharmacy={selected ? toPicker(selected) : null}
          pharmacies={pharmacies.map(toPicker)}
          helpline={settings.helpline.phone}
          orderHelp={{
            phone: settings.orderHelp.phone ?? null,
            hours: (locale === "kk" ? settings.orderHelp.hoursKk : locale === "en" ? settings.orderHelp.hoursEn : settings.orderHelp.hoursRu) || settings.orderHelp.hoursRu || null,
          }}
          showDemo={env.showDemoData}
          orderingEnabled={store.orderingEnabled}
          stalePharmacy={stale}
          pickerConfig={{ provider: geocoderProvider(), suggestions: suggestionsAvailable(), mapsKey: env.yandexMapsKey }}
        >
          {env.showDemoData ? (
            <div className="bg-warn-50 text-warn-700">
              <p className="container-page flex items-start gap-2 py-2 text-sm font-medium">
                <Icon name="alert" size={18} className="mt-px shrink-0" />
                {t.common.demoBanner}
              </p>
            </div>
          ) : null}
          <Header locale={locale} t={t} categories={categories} helpline={settings.helpline.phone} cityName={cityName} />
          <main id="main" className="flex-1">
            {/* Page changes cross-fade (styles: ::view-transition-*(.page) in globals.css). */}
            <ViewTransition default="page">
              <div>{children}</div>
            </ViewTransition>
          </main>
          <Footer locale={locale} t={t} helpline={settings.helpline.phone} company={settings.company} categories={categories} orderingEnabled={store.orderingEnabled} />
          <MobileBottomNav />
        </SiteProvider>
      </body>
    </html>
  );
}
