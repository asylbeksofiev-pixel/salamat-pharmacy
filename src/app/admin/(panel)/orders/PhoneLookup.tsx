"use client";
import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { inputCls } from "@/components/admin/ui";
import { formatDateTime } from "@/lib/format";
import { ORDER_STATUS_LABELS_RU, type OrderStatusValue } from "@/lib/order-status";
import { findOrdersByPhone, type PhoneLookupState } from "./actions";

/** Search by the customer's phone for requests about their data (access, correction, deletion). Sent as a POST. */
export function PhoneLookup() {
  const [state, action, pending] = useActionState<PhoneLookupState, FormData>(findOrdersByPhone, { ok: false });
  return (
    <details className="mb-4 rounded-[var(--radius-md)] border border-line bg-white">
      <summary className="sal-disclosure cursor-pointer p-3 text-sm font-semibold">Обращение покупателя о его данных: найти заявки по телефону</summary>
      <div className="px-3 pb-3">
        <form action={action} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            Телефон покупателя
            <input name="phone" type="tel" inputMode="tel" autoComplete="off" required className={inputCls} placeholder="8 701 123 45 67" />
          </label>
          <Button type="submit" size="sm" loading={pending}>Найти</Button>
        </form>
        {state.message && !pending ? <p role="status" className={state.ok ? "sal-admin-status mt-2 text-sm text-ink-soft" : "sal-admin-status mt-2 text-sm text-accent-600"}>{state.message}</p> : null}
        {state.orders?.length ? (
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {state.orders.map((o) => (
              <li key={o.id}>
                <Link href={`/admin/orders/${o.id}`} className="font-mono font-semibold text-brand-700 hover:underline">{o.publicId}</Link>
                {" · "}{formatDateTime(new Date(o.createdAt))} · {ORDER_STATUS_LABELS_RU[o.status as OrderStatusValue] ?? o.status} · <span className="font-mono text-xs">{o.phone}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}
