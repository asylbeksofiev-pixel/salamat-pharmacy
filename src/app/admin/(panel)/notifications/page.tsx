import { requireStaffPage } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { providerStatus } from "@/server/notifications/registry";
import { maskPhone } from "@/lib/phone";
import { AdminForm } from "@/components/admin/AdminForm";
import { Card, Field, PageHeader, SelectField, Table, Td } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Feedback";
import { addRecipient, deleteRecipient, setRecipientActive } from "./actions";

export const metadata = { title: "WhatsApp-получатели" };

export default async function NotificationsPage() {
  // Numbers of cashiers are staff contacts: only users with notifications.manage open this page.
  await requireStaffPage("notifications.manage");
  const [recipients, pharmacies] = await Promise.all([
    prisma.branchNotificationRecipient.findMany({ orderBy: [{ pharmacy: { sortOrder: "asc" } }, { createdAt: "asc" }], include: { pharmacy: { select: { code: true, addressRu: true } } } }),
    prisma.pharmacy.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, code: true, addressRu: true } }),
  ]);
  const wa = providerStatus();
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="WhatsApp-получатели" description="Рабочие номера касс и дежурных, которым уходит сообщение о новой заявке в их аптеку. Номера видны только здесь и только администраторам с этим правом." />
      {wa.active ? (wa.simulated ? <Notice tone="warning">Тестовый режим (mock): сообщения не отправляются, в карточках заявок это помечено.</Notice> : null) : <Notice tone="info">WhatsApp не подключён (WHATSAPP_PROVIDER = «{wa.selected}»). Получателей можно заполнить заранее; уведомления начнут уходить после подключения бота — см. docs/whatsapp-notifications.md.</Notice>}
      <Card title="Добавить получателя">
        <AdminForm action={addRecipient} submitLabel="Добавить" resetOnSuccess>
          <div className="grid gap-4 md:grid-cols-3">
            <SelectField label="Аптека" name="pharmacyId" options={pharmacies.map((p) => ({ value: p.id, label: `${p.code} · ${p.addressRu}` }))} />
            <Field label="Название" name="label" required placeholder="Касса 1" hint="Видно в карточке заявки вместо номера." />
            <Field label="Номер WhatsApp" name="phone" type="tel" required placeholder="+7 7XX XXX XX XX" hint="Рабочий номер, не личный номер сотрудника." />
          </div>
        </AdminForm>
      </Card>
      <Card title={`Получатели (${recipients.length})`}>
        <Table head={["Аптека", "Название", "Номер", "Состояние", ""]} empty={recipients.length ? undefined : "Получателей нет: заявки останутся в админке, но кассиров никто не уведомит"}>
          {recipients.map((r) => (
            <tr key={r.id}>
              <Td>{r.pharmacy.code} · {r.pharmacy.addressRu}</Td>
              <Td>{r.label}</Td>
              <Td className="font-mono text-xs whitespace-nowrap">{maskPhone(r.phone)}</Td>
              <Td>{r.isActive ? "включён" : <span className="text-muted">отключён</span>}</Td>
              <Td>
                <div className="flex flex-wrap gap-2">
                  <AdminForm action={setRecipientActive.bind(null, r.id, !r.isActive)} submitLabel={r.isActive ? "Отключить" : "Включить"} submitVariant="secondary" inline />
                  <AdminForm action={deleteRecipient.bind(null, r.id)} submitLabel="Удалить" submitVariant="danger" confirm="Удалить получателя? Ещё не отправленные уведомления ему будут отменены." inline />
                </div>
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
