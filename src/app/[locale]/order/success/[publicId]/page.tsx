import { notFound } from "next/navigation";
import { getDictionary, isLocale } from "@/lib/i18n";
import { OrderPageView } from "@/components/checkout/OrderPageView";

export async function generateMetadata({ params }: PageProps<"/[locale]/order/success/[publicId]">) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: getDictionary(locale).meta.orderSuccessTitle, robots: { index: false, follow: false } };
}

/** Right after checkout: "Order sent" header, then the same status page as /order/[publicId]. */
export default async function OrderSuccessPage({ params }: PageProps<"/[locale]/order/success/[publicId]">) {
  const { locale, publicId } = await params;
  if (!isLocale(locale)) notFound();
  return <OrderPageView locale={locale} publicId={publicId} variant="success" />;
}
