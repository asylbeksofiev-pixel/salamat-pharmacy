import { notFound } from "next/navigation";
import { getDictionary, isLocale } from "@/lib/i18n";
import { OrderPageView } from "@/components/checkout/OrderPageView";

export async function generateMetadata({ params }: PageProps<"/[locale]/order/[publicId]">) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: getDictionary(locale).meta.orderTitle, robots: { index: false, follow: false } };
}

/** Order tracking: status steps, last update, pharmacy and composition — only for the browser that placed it. */
export default async function OrderTrackingPage({ params }: PageProps<"/[locale]/order/[publicId]">) {
  const { locale, publicId } = await params;
  if (!isLocale(locale)) notFound();
  return <OrderPageView locale={locale} publicId={publicId} variant="track" />;
}
