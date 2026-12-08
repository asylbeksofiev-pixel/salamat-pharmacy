import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { pharmacyScope } from "@/server/auth/permissions";
import { prisma } from "@/server/db";
import { PageHeader } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Feedback";
import { PickupDesk } from "./PickupDesk";

export const metadata = { title: "Выдача заказов" };

export default async function PickupPage({ searchParams }: PageProps<"/admin/pickup">) {
  const user = await requireStaffPage("orders.issue");
  const denied = (await searchParams).denied;
  const scope = pharmacyScope(user, "orders.issue");
  const pharmacies = await prisma.pharmacy.findMany({
    where: scope === "all" ? { isActive: true } : { id: { in: scope } },
    orderBy: [{ sortOrder: "asc" }, { addressRu: "asc" }],
    select: { id: true, code: true, name: true, addressRu: true },
  });
  return (
    <div>
      <PageHeader
        title="Выдача заказов"
        description={
          <>
            Отсканируйте штрихкод с телефона покупателя или введите 6 цифр под ним. Сканирование только открывает заказ — выдача подтверждается кнопкой.{" "}
            <Link href="/admin/pickup/help" className="font-medium text-brand-700 hover:underline">Как проверить сканер</Link>
          </>
        }
      />
      {denied ? <Notice tone="danger" className="mb-4">Недостаточно прав для открытого раздела.</Notice> : null}
      {pharmacies.length ? (
        <PickupDesk pharmacies={pharmacies.map((p) => ({ id: p.id, label: `${p.name ? `${p.name}, ` : ""}${p.addressRu}`, code: p.code }))} />
      ) : (
        <Notice tone="warning">Вашей учётной записи не назначена ни одна аптека. Попросите администратора добавить аптеку в разделе «Сотрудники и роли».</Notice>
      )}
    </div>
  );
}
