import { NextResponse } from "next/server";
import { createQuestion } from "@/server/questions";
import { currentClientHash, isSameOrigin, readJsonLimited } from "@/server/request";
import { logEvent } from "@/server/log";

const MAX_BODY_BYTES = 8 * 1024;

/**
 * Saves a question to a pharmacist. The customer sees "sent" only after this answers 201, i.e. after the question is
 * in the database. No answer is generated: staff call back.
 */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const body = await readJsonLimited(req, MAX_BODY_BYTES);
  if (!body.ok) return NextResponse.json({ error: "too_large" }, { status: 413 });
  try {
    const result = await createQuestion(body.value, await currentClientHash());
    if (!result.ok) {
      const { ok: _ok, ...rest } = result;
      void _ok;
      return NextResponse.json(rest, { status: result.status });
    }
    logEvent("info", "pharmacist_question_created", { id: result.id });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (e) {
    logEvent("error", "pharmacist_question_failed", { error: (e as Error).name, code: (e as { code?: string }).code ?? null });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
