import Link from "next/link";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { fmt, getDictionary, isLocale, localizedPath, pickLocalized } from "@/lib/i18n";
import { formatDateTime, formatKzt } from "@/lib/format";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { pageMetadata } from "@/server/seo";
import { browserOrdersWhere } from "@/server/orders/owner";
import { planRepeat } from "@/server/orders/history";
import { EmptyState } from "@/components/ui/Feedback";
import { ButtonLink } from "@/components/ui/Button";
import { Icon } from "@/components/icons";
import { cn } from "@/components/ui/cn";
import { RepeatOrderButton } from "@/components/checkout/RepeatOrderButton";
import { OrderHelpButton } from "@/components/checkout/OrderHelpButton";
import { ForgetOrdersButton } from "@/components/checkout/ForgetOrdersButton";

export async function generateMetadata({ params }: PageProps<"/[locale]/orders">) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return pageMetadata(locale, "/orders", getDictionary(locale).meta.myOrdersTitle, null, { noindex: true });
}

const TONE: Record<string, string> = {
  NEW: "bg-warn-50 text-warn-700",
  PROCESSING: "bg-warn-50 text-warn-700",
  CONFIRMED: "bg-info-50 text-info-700",
  READY: "bg-brand-50 text-brand-800",
  COMPLETED: "bg-surface text-ink-soft",
  CANCELLED: "bg-accent-50 text-accent-700",
};

/**
 * "My orders": the orders placed in this browser (owner key or per-order cookie, src/server/orders/owner.ts).
 * There is no lookup by phone number or by order number here on purpose.
 */
export default async function MyOrdersPage({ params }: PageProps<"/[locale]/orders">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = getDictionary(locale);
  const href = (p: string) => localizedPath(locale, p);
  const where = browserOrdersWhere(await cookies());
  const settings = await getSettings();
  const orders = where
    ? await prisma.order.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          pharmacy: { select: { addressRu: true, addressKk: true } },
          items: { orderBy: { id: "asc" }, select: { variantId: true, catalogItemId: true, skuSnapshot: true, nameSnapshot: true, quantity: true } },
          events: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
        },
      })
    : [];
  const plans = await Promise.all(orders.map((o) => planRepeat(o.items, settings.checkout.maxQtyPerLine)));

  return (
    <div className="container-page max-w-4xl py-6 md:py-10">
      <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight sm:text-[2.25rem]">{t.myOrders.title}</h1>
      <p className="mt-2 flex items-start gap-2 text-[0.95rem] text-muted">
        <Icon name="shield" size={18} className="mt-0.5 shrink-0 text-brand-600" />
        {t.myOrders.intro}
      </p>
      {!orders.length ? (
        <EmptyState className="mt-6" icon="history" title={t.myOrders.empty} text={t.myOrders.emptyText} action={<ButtonLink href={href("/catalog")}>{t.cart.toCatalog}</ButtonLink>} />
      ) : (
        <ul className="anim-list mt-6 flex flex-col gap-3" data-testid="my-orders">
          {orders.map((o, idx) => {
            const updated = o.events[0]?.createdAt ?? o.createdAt;
            const names = o.items.map((i) => i.nameSnapshot);
            return (
              <li key={o.id} className="sal-card rounded-[var(--radius-xl)] border border-line bg-white p-4 sm:p-5" data-testid="my-order">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0">
                    <Link href={href(`/order/${o.publicId}`)} className="font-mono text-lg font-bold text-ink hover:text-brand-700">
                      {o.publicId}
                    </Link>
                    <p className="text-sm text-muted">
                      {formatDateTime(o.createdAt, locale)} · {fmt(t.myOrders.itemsCount, { count: o.items.length })}
                      {o.totalKzt ? <> · {formatKzt(o.totalKzt, locale)}</> : null}
                    </p>
                  </div>
                  <span className={cn("rounded-full px-3 py-1 text-sm font-semibold", TONE[o.status])}>{t.order.statuses[o.status]}</span>
                </div>
                <p className="mt-2 line-clamp-2 text-[0.95rem] text-ink-soft" lang="ru">
                  {names.slice(0, 4).join(", ")}
                  {names.length > 4 ? ` +${names.length - 4}` : ""}
                </p>
                <p className="mt-1.5 flex items-start gap-1.5 text-sm text-muted">
                  <Icon name="pin" size={16} className="mt-0.5 shrink-0 text-brand-600" />
                  <span className="min-w-0">{pickLocalized(locale, o.pharmacy.addressRu, o.pharmacy.addressKk)}</span>
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                  <span className="text-xs text-muted">{fmt(t.tracking.updatedAt, { date: formatDateTime(updated, locale) })}</span>
                  <div className="flex flex-wrap gap-2">
                    <ButtonLink href={href(`/order/${o.publicId}`)} variant="outline" size="sm" iconRight="chevronRight">
                      {t.myOrders.open}
                    </ButtonLink>
                    <RepeatOrderButton plan={plans[idx]!} maxQty={settings.checkout.maxQtyPerLine} size="sm" variant="secondary" />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-sm text-muted">{t.myOrders.repeatHint}</p>
      <div className="mt-8 grid gap-4 md:grid-cols-2">
        <OrderHelpButton />
        {orders.length ? <ForgetOrdersButton /> : null}
      </div>
    </div>
  );
}
