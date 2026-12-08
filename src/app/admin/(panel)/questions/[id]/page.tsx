import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { formatDateTime, formatPhone, telHref } from "@/lib/format";
import { QUESTION_STATUS_RU, QUESTION_TOPIC_RU, type QuestionTopic } from "@/lib/question-schema";
import { AdminForm } from "@/components/admin/AdminForm";
import { AdminLink, Card, PageHeader, SelectField, StatusPill, TextArea } from "@/components/admin/ui";
import { Notice } from "@/components/ui/Feedback";
import { updateQuestion } from "../actions";

export const metadata = { title: "Вопрос фармацевту" };

const LOCALE_RU: Record<string, string> = { ru: "русская", kk: "казахская", en: "английская" };

export default async function QuestionPage({ params }: PageProps<"/admin/questions/[id]">) {
  await requireStaffPage("questions.manage");
  const { id } = await params;
  const q = await prisma.pharmacistQuestion.findUnique({
    where: { id },
    include: { variant: { select: { slug: true, product: { select: { slug: true } } } }, handledBy: { select: { name: true } } },
  });
  if (!q) notFound();
  const productHref = q.catalogItemId ? `/catalog/item/${q.catalogItemId}` : q.variant ? `/product/${q.variant.product.slug}?sku=${q.variant.slug}` : null;
  return (
    <div>
      <PageHeader
        title="Вопрос фармацевту"
        description={`Получен ${formatDateTime(q.createdAt)} · ${LOCALE_RU[q.locale] ?? q.locale} версия сайта`}
        actions={<StatusPill status={q.status} label={QUESTION_STATUS_RU[q.status]} />}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex flex-col gap-5">
          <Notice tone="info">
            Перезвоните покупателю и ответьте по фактам о товаре (состав, применение по инструкции, характеристики). При вопросах о
            лечении и симптомах рекомендуйте обратиться к врачу. Ответ на сайте автоматически не формируется.
          </Notice>
          <Card title="Товар">
            <p className="font-semibold">{productHref ? <AdminLink href={productHref}>{q.productName}</AdminLink> : q.productName}</p>
            {q.productArticle ? <p className="mt-1 text-sm text-muted">Артикул: <span className="font-mono">{q.productArticle}</span></p> : null}
          </Card>
          <Card title={`Вопрос · ${QUESTION_TOPIC_RU[q.topic as QuestionTopic] ?? q.topic}`}>
            <p className="whitespace-pre-line" data-testid="question-text">{q.question}</p>
          </Card>
        </div>
        <div className="flex flex-col gap-5">
          <Card title="Покупатель">
            {q.anonymizedAt ? (
              <p className="text-sm text-muted">Контакты и текст вопроса обезличены {formatDateTime(q.anonymizedAt)} по сроку хранения.</p>
            ) : (
              <dl className="grid gap-2 text-sm">
                {q.customerName ? <><dt className="text-muted">Имя</dt><dd className="font-semibold">{q.customerName}</dd></> : null}
                <dt className="text-muted">Телефон</dt>
                <dd><a className="font-semibold text-brand-700 hover:underline" href={telHref(q.customerPhone)}>{formatPhone(q.customerPhone)}</a></dd>
                <dt className="text-muted">Согласие на обработку ПДн</dt>
                <dd>{formatDateTime(q.consentAt)} · {q.consentVersion}</dd>
              </dl>
            )}
            {q.handledAt ? <p className="mt-3 text-xs text-muted">Обработан {formatDateTime(q.handledAt)} · {q.handledBy?.name ?? "сотрудник удалён"}</p> : null}
          </Card>
          {!q.anonymizedAt ? (
            <Card title="Обработка">
              <AdminForm action={updateQuestion.bind(null, q.id)} submitLabel="Сохранить">
                <SelectField label="Статус" name="status" defaultValue={q.status} options={(["NEW", "IN_PROGRESS", "ANSWERED", "CLOSED"] as const).map((s) => ({ value: s, label: QUESTION_STATUS_RU[s] }))} />
                <TextArea label="Заметка для коллег (покупатель её не видит)" name="staffNote" defaultValue={q.staffNote} rows={3} />
              </AdminForm>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
