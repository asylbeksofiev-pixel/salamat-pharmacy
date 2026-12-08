// The customer's order page: right after checkout (/order/success/[publicId]) and later from "My orders"
// (/order/[publicId]). Status, last update, pickup pharmacy, composition and the pickup code are shown only to the
// browser that placed the order (src/server/orders/owner.ts). The order number alone opens nothing.
import Link from "next/link";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { fmt, getDictionary, localizedPath, pickLocalized, type Locale } from "@/lib/i18n";
import { formatDateTime, formatKzt, formatPhone, telHref } from "@/lib/format";
import { buildTracking } from "@/lib/order-tracking";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/settings";
import { isOrderOwner } from "@/server/orders/owner";
import { planRepeat } from "@/server/orders/history";
import { derivePickupCodes, ensurePickupCode, pickupCodeState } from "@/server/orders/pickup";
import { ButtonLink } from "../ui/Button";
import { Notice } from "../ui/Feedback";
import { Icon } from "../icons";
import { PickupCode } from "./PickupCode";
import { RememberOrder } from "./RecentOrders";
import { OrderTracker } from "./OrderTracker";
import { RepeatOrderButton } from "./RepeatOrderButton";
import { OrderHelpButton } from "./OrderHelpButton";

export const PUBLIC_ID_RE = /^S-[2-9A-Z]{4}-[2-9A-Z]{4}$/;
const ACTIVE = ["NEW", "PROCESSING", "CONFIRMED", "READY"];

export async function OrderPageView({ locale, publicId, variant }: { locale: Locale; publicId: string; variant: "success" | "track" }) {
  if (!PUBLIC_ID_RE.test(publicId)) notFound();
  const t = getDictionary(locale);
  const order = await prisma.order.findUnique({
    where: { publicId },
    include: {
      pharmacy: { select: { name: true, slug: true, addressRu: true, addressKk: true, phones: true } },
      items: { orderBy: { id: "asc" }, include: { variant: { select: { salamatSku: true } } } },
      events: { orderBy: { createdAt: "asc" }, select: { toStatus: true, createdAt: true } },
    },
  });
  if (!order) notFound();
  const jar = await cookies();
  const owner = isOrderOwner(jar, order);
  const settings = await getSettings();
  const phone = order.pharmacy.phones[0] ?? settings.helpline.phone;
  const active = ACTIVE.includes(order.status);
  const href = (p: string) => localizedPath(locale, p);

  const header =
    variant === "success" ? (
      <div className="flex flex-col items-center text-center">
        <span className="sal-reveal grid size-16 place-items-center rounded-full bg-brand-50 text-brand-600">
          <Icon name="checkCircle" size={36} />
        </span>
        <h1 className="mt-4 text-[1.9rem] font-bold tracking-tight">{t.order.successTitle}</h1>
        <p className="mt-2 text-muted">{t.order.number}</p>
        <p className="mt-1 rounded-[var(--radius-md)] bg-surface px-4 py-2 font-mono text-2xl font-bold tracking-wider text-ink">{order.publicId}</p>
        <p className="mt-4 max-w-xl text-ink-soft">{t.order.successText}</p>
      </div>
    ) : (
      <div>
        <Link href={href("/orders")} className="-ml-2 inline-flex h-11 items-center gap-1 rounded-[var(--radius-md)] px-2 text-[0.95rem] font-semibold text-ink-soft transition-colors hover:bg-surface hover:text-ink">
          <Icon name="chevronLeft" size={20} />
          {t.myOrders.title}
        </Link>
        <h1 className="mt-1 text-[1.75rem] leading-tight font-bold tracking-tight sm:text-[2.125rem]">
          {fmt(t.tracking.title, { publicId: order.publicId })}
        </h1>
      </div>
    );

  if (!owner) {
    // Somebody with the number only (or another device): no status, composition or code.
    return (
      <div className="container-page max-w-3xl py-8 md:py-10">
        {header}
        {variant === "success" ? (
          <Notice tone="warning" className="mt-6">{t.order.notReadyYet}</Notice>
        ) : null}
        <Notice tone="info" icon="shield" title={t.tracking.notOwnerTitle} className="mt-6">
          {t.tracking.notOwnerText}
        </Notice>
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <OrderHelpButton />
          <ButtonLink href={href("/orders")} variant="outline" size="lg" icon="history" className="h-auto min-h-16">
            {t.myOrders.title}
          </ButtonLink>
        </div>
      </div>
    );
  }

  const tracking = buildTracking(order.status, order.createdAt, order.events);
  // Orders placed before pickup codes existed get theirs here, the first time the customer opens the page.
  const pickup = active ? await ensurePickupCode(order.id) : null;
  const codeState = pickupCodeState(pickup);
  const codes = pickup && codeState === "active" ? derivePickupCodes(pickup.seed) : null;
  const plan = await planRepeat(order.items, settings.checkout.maxQtyPerLine);
  const pageHref = href(variant === "success" ? `/order/success/${publicId}` : `/order/${publicId}`);
  const pharmacyAddress = pickLocalized(locale, order.pharmacy.addressRu, order.pharmacy.addressKk);

  const stateNotice =
    order.status === "NEW" || order.status === "PROCESSING" ? (
      <Notice tone="warning" className="mt-4">{t.order.stateNew}</Notice>
    ) : order.status === "CONFIRMED" ? (
      <Notice tone="info" className="mt-4">{t.order.stateConfirmed}</Notice>
    ) : order.status === "READY" ? (
      <Notice tone="success" className="mt-4">{t.order.stateReady}</Notice>
    ) : order.status === "COMPLETED" ? (
      <Notice tone="success" className="mt-4">{t.order.stateIssued.replace("{date}", formatDateTime(order.issuedAt ?? order.updatedAt, locale))}</Notice>
    ) : (
      <Notice tone="danger" className="mt-4">{t.order.stateCancelled}</Notice>
    );

  return (
    <div className="container-page max-w-3xl py-8 md:py-10">
      {header}
      <RememberOrder publicId={order.publicId} />
      <div className="mt-6">
        <OrderTracker tracking={tracking} t={t} locale={locale} />
        {stateNotice}
      </div>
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
      ) : active && codeState === "expired" ? (
        <Notice tone="warning" className="mt-6">{t.order.codeExpired}</Notice>
      ) : null}
      {order.forOther && order.recipientName ? (
        <Notice tone="info" icon="users" className="mt-6">{fmt(t.tracking.forOtherNote, { name: order.recipientName })}</Notice>
      ) : null}
      <div className="mt-6 rounded-[var(--radius-xl)] border border-line bg-white p-5">
        <dl className="grid gap-3 text-[0.95rem] sm:grid-cols-[12rem_1fr]">
          <dt className="text-muted">{t.order.status}</dt>
          <dd className="font-semibold" data-testid="order-status">{t.order.statuses[order.status]}</dd>
          <dt className="text-muted">{t.order.placedAt}</dt>
          <dd>{formatDateTime(order.createdAt, locale)}</dd>
          <dt className="text-muted">{t.tracking.pharmacyAddress}</dt>
          <dd className="font-semibold">
            {order.pharmacy.name ? <span className="block">{order.pharmacy.name}</span> : null}
            <Link href={href(`/pharmacies/${order.pharmacy.slug}`)} className="text-brand-700 underline-offset-2 hover:underline" lang={locale === "kk" && order.pharmacy.addressKk ? "kk" : "ru"}>
              {pharmacyAddress}
            </Link>
          </dd>
          <dt className="text-muted">{t.order.method}</dt>
          <dd>{order.fulfillment === "PICKUP" ? (settings.checkout.deliveryEnabled ? t.checkout.pickup : t.tracking.pickupOnly) : t.checkout.delivery}</dd>
          {order.forOther && order.recipientName ? (
            <>
              <dt className="text-muted">{t.tracking.recipient}</dt>
              <dd>{order.recipientName}</dd>
            </>
          ) : null}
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
        <div className="mt-5 flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted">{t.myOrders.repeatHint}</p>
          <RepeatOrderButton plan={plan} maxQty={settings.checkout.maxQtyPerLine} variant="secondary" />
        </div>
      </div>
      <OrderHelpButton publicId={order.publicId} className="mt-6" />
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {active ? (
          <a href={pageHref} className="press inline-flex h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong px-4 font-semibold hover:border-brand-600">
            <Icon name="history" size={18} />
            {t.order.refresh}
          </a>
        ) : null}
        <ButtonLink href={href("/orders")} variant="outline" icon="box">
          {t.myOrders.all}
        </ButtonLink>
        <ButtonLink href={href("/catalog")}>{t.order.backToCatalog}</ButtonLink>
        <a href={telHref(phone)} className="press inline-flex h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line-strong px-4 font-semibold hover:border-brand-600">
          <Icon name="phone" size={18} />
          {formatPhone(phone)}
        </a>
      </div>
    </div>
  );
}
