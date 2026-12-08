import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requireStaffPage } from "@/server/auth/session";
import { can, pharmacyScope } from "@/server/auth/permissions";
import { prisma } from "@/server/db";
import { ORDER_STATUSES, ORDER_STATUS_LABELS_RU, type OrderStatusValue } from "@/lib/order-status";
import { formatDateTime, formatKzt } from "@/lib/format";
import { maskPhone } from "@/lib/phone";
import { PhoneLookup } from "./PhoneLookup";
import { pendingNotificationWhere } from "@/server/orders/notify";
import { deadlineLabel, deadlineState, isAwaitingAnswer } from "@/lib/order-deadline";
import { getSettings } from "@/server/settings";
import { describeNotification } from "@/lib/notification-labels";
import { AdminPagination, PageHeader, StatusPill, Table, Td, inputCls } from "@/components/admin/ui";

export const metadata = { title: "Заявки" };
const PAGE = 30;

export default async function OrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  const user = await requireStaffPage("orders.read");
  const sp = await searchParams;
  const scope = pharmacyScope(user, "orders.read");
  const status = typeof sp.status === "string" && (ORDER_STATUSES as readonly string[]).includes(sp.status) ? (sp.status as OrderStatusValue) : undefined;
  const pharmacyId = typeof sp.pharmacy === "string" ? sp.pharmacy : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim().toUpperCase().slice(0, 20) : "";
  const showContacts = can(user, "orders.contacts");
  const lostNotices = sp.notify === "failed";
  const waFailed = sp.wa === "failed";
  // Branch staff land on the requests that wait for an answer, the oldest first; "Все" shows everything.
  const urgent = sp.view === "urgent" || (sp.view !== "all" && scope !== "all" && !status && !q && !lostNotices && !waFailed);
  const responseMinutes = (await getSettings()).checkout.responseMinutes;
  const now = new Date();
  const page = Math.max(1, Number(sp.page) || 1);
  const where: Prisma.OrderWhereInput = {
    ...(scope === "all" ? {} : { pharmacyId: { in: scope } }),
    ...(pharmacyId && (scope === "all" || scope.includes(pharmacyId)) ? { pharmacyId } : {}),
    ...(urgent ? { status: { in: ["NEW" as const, "PROCESSING" as const] } } : status ? { status } : {}),
    ...(q ? { publicId: { contains: q } } : {}),
    ...(lostNotices ? { AND: [pendingNotificationWhere()] } : {}),
    ...(waFailed ? { notifications: { some: { status: "FAILED" as const } } } : {}),
  };
  const [orders, total, pharmacies, counts] = await Promise.all([
    prisma.order.findMany({ where, orderBy: { createdAt: urgent ? "asc" : "desc" }, take: PAGE, skip: (page - 1) * PAGE, include: { pharmacy: { select: { addressRu: true } }, _count: { select: { items: true } }, notifications: { select: { status: true, attempts: true, lastError: true, provider: true } } } }),
    prisma.order.count({ where }),
    prisma.pharmacy.findMany({ where: scope === "all" ? {} : { id: { in: scope } }, orderBy: { sortOrder: "asc" }, select: { id: true, addressRu: true } }),
    prisma.order.groupBy({ by: ["status"], where: scope === "all" ? {} : { pharmacyId: { in: scope } }, _count: true }),
  ]);
  const qs = (p: number) => {
    const u = new URLSearchParams();
    if (status) u.set("status", status);
    if (!status && !urgent && scope !== "all") u.set("view", "all");
    if (urgent && sp.view === "urgent") u.set("view", "urgent");
    if (pharmacyId) u.set("pharmacy", pharmacyId);
    if (q) u.set("q", q);
    if (lostNotices) u.set("notify", "failed");
    if (waFailed) u.set("wa", "failed");
    if (p > 1) u.set("page", String(p));
    return `/admin/orders${u.toString() ? `?${u}` : ""}`;
  };
  return (
    <div>
      <PageHeader title="Заявки" description={`Заявка становится заказом только после подтверждения оператором. Срок ответа аптеки — ${responseMinutes} мин с момента заявки.`} />
      {scope !== "all" ? <p className="mb-3 text-sm text-ink-soft">Ваши аптеки: <b>{pharmacies.map((p) => p.addressRu).join("; ")}</b></p> : null}
      {lostNotices ? <p className="mb-3 text-sm text-warn-700">Показаны новые заявки, о которых не ушло e-mail-уведомление. <Link href="/admin/orders" className="underline">Показать все</Link></p> : null}
      {waFailed ? <p className="mb-3 text-sm text-warn-700">Показаны заявки с ошибкой WhatsApp-уведомления. <Link href="/admin/orders" className="underline">Показать все</Link></p> : null}
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/admin/orders?view=urgent" className={`rounded-full px-3 py-1.5 text-sm font-medium ${urgent ? "bg-brand-600 text-white" : "bg-white border border-line"}`}>Ждут ответа <span className="opacity-70">{(counts.find((c) => c.status === "NEW")?._count ?? 0) + (counts.find((c) => c.status === "PROCESSING")?._count ?? 0)}</span></Link>
        <Link href="/admin/orders?view=all" className={`rounded-full px-3 py-1.5 text-sm font-medium ${!status && !urgent ? "bg-brand-600 text-white" : "bg-white border border-line"}`}>Все</Link>
        {ORDER_STATUSES.map((s) => (
          <Link key={s} href={`/admin/orders?status=${s}`} className={`rounded-full px-3 py-1.5 text-sm font-medium ${!urgent && status === s ? "bg-brand-600 text-white" : "bg-white border border-line"}`}>
            {ORDER_STATUS_LABELS_RU[s]} <span className="opacity-70">{counts.find((c) => c.status === s)?._count ?? 0}</span>
          </Link>
        ))}
      </div>
      <form className="mb-4 flex flex-wrap items-end gap-2" method="get">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <label className="flex flex-col gap-1 text-sm">Аптека
          <select name="pharmacy" defaultValue={pharmacyId ?? ""} className={`${inputCls} min-w-64`}>
            <option value="">Все доступные</option>
            {pharmacies.map((p) => <option key={p.id} value={p.id}>{p.addressRu}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">Номер заявки
          <input name="q" defaultValue={q} className={inputCls} placeholder="S-XXXX" />
        </label>
        {lostNotices ? <input type="hidden" name="notify" value="failed" /> : null}
        {waFailed ? <input type="hidden" name="wa" value="failed" /> : null}
        <button className="h-10 rounded-[var(--radius-md)] bg-brand-600 px-4 text-sm font-semibold text-white">Показать</button>
      </form>
      {showContacts ? <PhoneLookup /> : null}
      <Table head={["Номер", "Создана", "Аптека", "Позиций", "Сумма", showContacts ? "Телефон" : "", "Статус", "Срок ответа", "E-mail", "WhatsApp"]} empty={orders.length ? undefined : "Заявок нет"}>
        {orders.map((o) => (
          <tr key={o.id} className="hover:bg-surface/60">
            <Td><Link href={`/admin/orders/${o.id}`} className="font-mono font-semibold text-brand-700 hover:underline">{o.publicId}</Link></Td>
            <Td className="whitespace-nowrap">{formatDateTime(o.createdAt)}</Td>
            <Td>{o.pharmacy.addressRu}</Td>
            <Td>{o._count.items}</Td>
            <Td className="whitespace-nowrap">{o.totalKzt ? formatKzt(o.totalKzt) : "—"}{o.hasUnpricedItems ? <span className="block text-xs text-warn-700">есть позиции без цены</span> : null}</Td>
            <Td className="whitespace-nowrap font-mono text-xs">{showContacts && o.customerPhone.startsWith("+") ? maskPhone(o.customerPhone) : ""}</Td>
            <Td><StatusPill status={o.status} label={ORDER_STATUS_LABELS_RU[o.status]} /></Td>
            <Td className="text-xs whitespace-nowrap">{isAwaitingAnswer(o.status) ? (() => { const d = deadlineState(o.createdAt, responseMinutes, now); return <span className={d.overdue ? "font-semibold text-accent-600" : "text-ink-soft"}>{deadlineLabel(d)}</span>; })() : <span className="text-muted">—</span>}</Td>
            <Td className="text-xs">{o.notifiedAt ? "отправлено" : <span className="text-muted">{o.notifyError ?? "—"}</span>}</Td>
            <Td className="text-xs">{o.notifications.length ? [...new Set(o.notifications.map((n) => describeNotification(n).label))].join(", ") : <span className="text-muted">—</span>}</Td>
          </tr>
        ))}
      </Table>
      <AdminPagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={qs} />
    </div>
  );
}
