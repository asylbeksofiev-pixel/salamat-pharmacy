import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { getDictionary, isLocale, localizedPath, pickLocalized } from "@/lib/i18n";
import { formatDateTime, formatKzt, formatPhone, telHref } from "@/lib/format";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { ORDER_COOKIE_PREFIX } from "@/server/orders/constants";
import { canViewOrder } from "@/server/orders/access";
import { derivePickupCodes, ensurePickupCode, pickupCodeState } from "@/server/orders/pickup";
import { ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Feedback";
import { Icon } from "@/components/icons";
import { PickupCode } from "@/components/checkout/PickupCode";
import { RememberOrder } from "@/components/checkout/RecentOrders";

export async function generateMetadata({ params }: PageProps<"/[locale]/order/success/[publicId]">) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { title: getDictionary(locale).meta.orderSuccessTitle, robots: { index: false, follow: false } };
}

const ACTIVE = ["NEW", "PROCESSING", "CONFIRMED", "READY"];

export default async function OrderSuccessPage({ params }: PageProps<"/[locale]/order/success/[publicId]">) {
  const { locale, publicId } = await params;
  if (!isLocale(locale) || !/^S-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(publicId)) notFound();
  const t = getDictionary(locale);
  const order = await prisma.order.findUnique({
    where: { publicId },
    include: {
      pharmacy: { select: { name: true, addressRu: true, addressKk: true, phones: true } },
      items: { orderBy: { id: "asc" }, include: { variant: { select: { salamatSku: true } } } },
    },
  });
  if (!order) notFound();
  // Details and the pickup code are shown only in the browser that submitted the request: /api/orders sets a cookie
  // with a token signed by the server; a cookie with any other value (made up by someone who knows the number) shows
  // nothing. The order number alone is not a secret and never opens the order or its code.
  const jar = await cookies();
  const owner = canViewOrder(publicId, jar.get(`${ORDER_COOKIE_PREFIX}${publicId}`)?.value);
  const settings = await getSettings();
  const phone = order.pharmacy.phones[0] ?? settings.helpline.phone;
  const active = ACTIVE.includes(order.status);
  // Orders placed before pickup codes existed get theirs here, the first time the customer opens the page.
  const pickup = owner && active ? await ensurePickupCode(order.id) : null;
  const codeState = pickupCodeState(pickup);
  const codes = pickup && codeState === "active" ? derivePickupCodes(pickup.seed) : null;
  const pageHref = localizedPath(locale, `/order/success/${publicId}`);

  const stateNotice = !owner ? (
    <Notice tone="warning" className="mt-6">{t.order.notReadyYet}</Notice>
  ) : order.status === "NEW" || order.status === "PROCESSING" ? (
    <Notice tone="warning" className="mt-6">{t.order.stateNew}</Notice>
  ) : order.status === "CONFIRMED" ? (
    <Notice tone="info" className="mt-6">{t.order.stateConfirmed}</Notice>
  ) : order.status === "READY" ? (
    <Notice tone="success" className="mt-6">{t.order.stateReady}</Notice>
  ) : order.status === "COMPLETED" ? (
    <Notice tone="success" className="mt-6">{t.order.stateIssued.replace("{date}", formatDateTime(order.issuedAt ?? order.updatedAt, locale))}</Notice>
  ) : (
    <Notice tone="danger" className="mt-6">{t.order.stateCancelled}</Notice>
  );

  return (
    <div className="container-page max-w-3xl py-10">
      <div className="flex flex-col items-center text-center">
        <span className="grid size-16 place-items-center rounded-full bg-brand-50 text-brand-600">
          <Icon name="checkCircle" size={36} />
        </span>
        <h1 className="mt-4 text-[1.9rem] font-bold tracking-tight">{t.order.successTitle}</h1>
        <p className="mt-2 text-muted">{t.order.number}</p>
        <p className="mt-1 rounded-[var(--radius-md)] bg-surface px-4 py-2 font-mono text-2xl font-bold tracking-wider text-ink">{order.publicId}</p>
        <p className="mt-4 max-w-xl text-ink-soft">{t.order.successText}</p>
      </div>
      {stateNotice}
      {owner ? <RememberOrder publicId={order.publicId} /> : null}
      {codes && pickup ? (
        <PickupCode
          barcode={codes.barcode}
          shortCode={codes.shortCode}
          publicId={order.publicId}
          note={`${order.status === "READY" ? "" : `${t.order.codeLaterNote} `}${t.order.codeValidUntil.replace("{date}", formatDateTime(pickup.expiresAt, locale))}`}
          texts={{
            title: t.order.codeTitle,
            hint: t.order.codeHint,
            show: t.order.showBarcode,
            close: t.order.closeBarcode,
            manualLabel: t.order.manualCode,
            brightness: t.order.brightness,
            barcodeLabel: t.order.barcodeLabel,
            orderNumber: t.order.number,
          }}
        />
      ) : owner && active && codeState === "expired" ? (
        <Notice tone="warning" className="mt-6">{t.order.codeExpired}</Notice>
      ) : null}
      {owner ? (
        <div className="mt-6 rounded-[var(--radius-xl)] border border-line bg-white p-5">
          <dl className="grid gap-3 text-[0.95rem] sm:grid-cols-[12rem_1fr]">
            <dt className="text-muted">{t.order.status}</dt>
            <dd className="font-semibold" data-testid="order-status">{t.order.statuses[order.status]}</dd>
            <dt className="text-muted">{t.order.placedAt}</dt>
            <dd>{formatDateTime(order.createdAt, locale)}</dd>
            <dt className="text-muted">{t.order.pharmacy}</dt>
            <dd className="font-semibold">
              {order.pharmacy.name ? <span className="block">{order.pharmacy.name}</span> : null}
              {pickLocalized(locale, order.pharmacy.addressRu, order.pharmacy.addressKk)}
            </dd>
            <dt className="text-muted">{t.order.method}</dt>
            <dd>{order.fulfillment === "PICKUP" ? t.checkout.pickup : t.checkout.delivery}</dd>
          </dl>
          <h2 className="mt-5 mb-2 font-semibold">{t.order.items}</h2>
          {order.status === "NEW" || order.status === "PROCESSING" ? <p className="mb-2 text-sm text-warn-700">{t.order.pricesNotConfirmed}</p> : null}
          <ul className="divide-y divide-line">
            {order.items.map((i) => {
              const article = i.variant?.salamatSku ?? (!i.variantId && i.skuSnapshot && !i.skuSnapshot.startsWith("#") ? i.skuSnapshot : null);
              return (
                <li key={i.id} className="flex justify-between gap-4 py-2.5 text-[0.95rem]">
                  <span className="min-w-0">
                    <span className="break-words">{i.nameSnapshot}</span>
                    <span className="block text-xs text-muted">
                      {article ? <>{t.items.article}: <span className="font-mono">{article}</span> · </> : null}
                      {t.order.quantity}: {i.quantity} {t.order.pieces}
                    </span>
                  </span>
                  <span className="shrink-0 text-right font-semibold">{i.lineTotalKzt !== null ? formatKzt(i.lineTotalKzt, locale) : <span className="font-normal text-muted">{t.order.priceTbd}</span>}</span>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex justify-between gap-4 border-t border-line pt-3">
            <span className="text-ink-soft">{order.hasUnpricedItems ? t.order.totalPending : t.order.totalConfirmed}</span>
            {order.totalKzt ? <span className="text-xl font-bold">{formatKzt(order.totalKzt, locale)}</span> : null}
          </div>
        </div>
      ) : null}
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {owner && active ? (
          <a href={pageHref} className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong px-4 font-semibold hover:border-brand-600">
            <Icon name="history" size={18} />
            {t.order.refresh}
          </a>
        ) : null}
        <ButtonLink href={localizedPath(locale, "/catalog")}>{t.order.backToCatalog}</ButtonLink>
        <a href={telHref(phone)} className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong px-4 font-semibold hover:border-brand-600">
          <Icon name="phone" size={18} />
          {formatPhone(phone)}
        </a>
      </div>
    </div>
  );
}
