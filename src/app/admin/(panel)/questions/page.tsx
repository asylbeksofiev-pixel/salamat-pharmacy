import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requireStaffPage } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { formatDateTime } from "@/lib/format";
import { maskPhone } from "@/lib/phone";
import { QUESTION_STATUS_RU, QUESTION_TOPIC_RU, type QuestionTopic } from "@/lib/question-schema";
import { AdminPagination, PageHeader, StatusPill, Table, Td } from "@/components/admin/ui";

export const metadata = { title: "Вопросы фармацевту" };
const PAGE = 30;
const STATUSES = ["NEW", "IN_PROGRESS", "ANSWERED", "CLOSED"] as const;
type Status = (typeof STATUSES)[number];

export default async function QuestionsPage({ searchParams }: PageProps<"/admin/questions">) {
  await requireStaffPage("questions.manage");
  const sp = await searchParams;
  const status = typeof sp.status === "string" && (STATUSES as readonly string[]).includes(sp.status) ? (sp.status as Status) : undefined;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: Prisma.PharmacistQuestionWhereInput = status ? { status } : {};
  const [rows, total, counts] = await Promise.all([
    prisma.pharmacistQuestion.findMany({ where, orderBy: { createdAt: "desc" }, take: PAGE, skip: (page - 1) * PAGE }),
    prisma.pharmacistQuestion.count({ where }),
    prisma.pharmacistQuestion.groupBy({ by: ["status"], _count: true }),
  ]);
  const qs = (p: number) => `/admin/questions?${new URLSearchParams({ ...(status ? { status } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`;
  return (
    <div>
      <PageHeader
        title="Вопросы фармацевту"
        description="Вопросы покупателей со страниц товаров. Перезвоните покупателю и отметьте ответ. Сайт не отвечает на вопросы автоматически."
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/admin/questions" className={`rounded-full px-3 py-1.5 text-sm font-medium ${!status ? "bg-brand-600 text-white" : "border border-line bg-white"}`}>Все</Link>
        {STATUSES.map((s) => (
          <Link key={s} href={`/admin/questions?status=${s}`} className={`rounded-full px-3 py-1.5 text-sm font-medium ${status === s ? "bg-brand-600 text-white" : "border border-line bg-white"}`}>
            {QUESTION_STATUS_RU[s]} <span className="opacity-70">{counts.find((c) => c.status === s)?._count ?? 0}</span>
          </Link>
        ))}
      </div>
      <Table head={["Получен", "Товар", "Тема", "Вопрос", "Телефон", "Статус"]} empty={rows.length ? undefined : "Вопросов нет"}>
        {rows.map((q) => (
          <tr key={q.id} className="hover:bg-surface/60">
            <Td className="whitespace-nowrap">
              <Link href={`/admin/questions/${q.id}`} className="font-semibold text-brand-700 hover:underline">{formatDateTime(q.createdAt)}</Link>
            </Td>
            <Td>
              <span className="font-medium">{q.productName}</span>
              {q.productArticle ? <span className="block text-xs text-muted">Артикул: <span className="font-mono">{q.productArticle}</span></span> : null}
            </Td>
            <Td>{QUESTION_TOPIC_RU[q.topic as QuestionTopic] ?? q.topic}</Td>
            <Td className="max-w-sm"><span className="line-clamp-2">{q.question}</span></Td>
            <Td className="font-mono text-xs whitespace-nowrap">{q.customerPhone.startsWith("+") ? maskPhone(q.customerPhone) : "—"}</Td>
            <Td><StatusPill status={q.status} label={QUESTION_STATUS_RU[q.status]} /></Td>
          </tr>
        ))}
      </Table>
      <AdminPagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={qs} />
    </div>
  );
}
