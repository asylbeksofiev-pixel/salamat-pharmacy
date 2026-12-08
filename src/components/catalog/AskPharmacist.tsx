"use client";
// "Ask a pharmacist" on a product page. The customer leaves a question about the product (composition, use,
// characteristics) and a phone number; staff see it in the admin panel (/admin/questions) and call back.
// Nothing here answers automatically, and the "sent" state appears only after the server has saved the question
// (201 from /api/questions). Consent to data processing is unchecked by default and is checked again on the server.
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { formatPhoneInput } from "@/lib/phone";
import { fmt } from "@/lib/i18n/config";
import { QUESTION_MAX, QUESTION_TOPICS, type QuestionTopic } from "@/lib/question-schema";
import { useSite } from "../site/SiteProvider";
import { Modal } from "../ui/Dialog";
import { Button } from "../ui/Button";
import { Checkbox, Input, Textarea } from "../ui/Field";
import { Notice } from "../ui/Feedback";
import { Icon } from "../icons";
import { cn } from "../ui/cn";

type Field = "topic" | "question" | "name" | "phone" | "consent" | "form";
type Errors = Partial<Record<Field, string>>;
type ErrorKey = keyof ReturnType<typeof useSite>["t"]["askPharmacist"]["errors"];

export function AskPharmacist({ productRef, productName, className }: { productRef: string; productName: string; className?: string }) {
  const { t, locale, href } = useSite();
  const a = t.askPharmacist;
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<QuestionTopic | null>(null);
  const [question, setQuestion] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const topicLabelId = useId();

  const msg = (code: string | undefined): string => (code && code in a.errors ? a.errors[code as ErrorKey] : a.errors.generic);

  function close() {
    setOpen(false);
    if (sent) {
      // Next question starts from a clean form; the phone is kept for convenience within this page view.
      setSent(false);
      setTopic(null);
      setQuestion("");
      setConsent(false);
      setErrors({});
    }
  }

  async function onSubmit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (submitting) return;
    const local: Errors = {};
    if (!topic) local.topic = a.errors.topicRequired;
    if (!question.trim()) local.question = a.errors.questionRequired;
    else if (question.trim().length > QUESTION_MAX) local.question = a.errors.questionTooLong;
    if (!phone.trim()) local.phone = a.errors.phoneRequired;
    else if (phone.replace(/\D/g, "").length !== 11) local.phone = a.errors.phoneInvalid;
    if (!consent) local.consent = a.errors.consentRequired;
    setErrors(local);
    if (Object.keys(local).length) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/questions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productRef, topic, question: question.trim(), name: name.trim(), phone, consent: true, locale }),
      });
      if (res.status === 201) {
        setSent(true);
        return;
      }
      const data = (await res.json().catch(() => null)) as { errors?: Record<string, string>; code?: string } | null;
      if (data?.errors) {
        const next: Errors = {};
        for (const [k, v] of Object.entries(data.errors)) {
          const field = (["topic", "question", "name", "phone", "consent"] as const).find((f) => f === k) ?? "form";
          next[field] = msg(v);
        }
        setErrors(next);
      } else {
        setErrors({ form: msg(data?.code) });
      }
    } catch {
      setErrors({ form: a.errors.generic });
    } finally {
      setSubmitting(false);
    }
  }

  const [before, after] = a.consent.split("{link}");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-testid="ask-pharmacist"
        className={cn(
          "press group flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-md)] border border-line-strong bg-white px-3.5 py-2 text-left transition-colors hover:border-brand-600 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-600",
          className,
        )}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
          <Icon name="message" size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block leading-snug font-semibold text-ink">{a.button}</span>
          <span className="block text-sm leading-snug text-muted">{a.topics.composition} · {a.topics.usage} · {a.topics.characteristics}</span>
        </span>
        <Icon name="chevronRight" size={18} className="shrink-0 text-muted transition-transform duration-200 motion-safe:group-hover:translate-x-0.5" />
      </button>

      <Modal open={open} onClose={close} title={sent ? a.sentTitle : a.title} closeLabel={t.common.close} description={sent ? undefined : fmt(a.about, { name: productName })}>
        {sent ? (
          <div className="sal-rise flex flex-col items-center gap-4 py-2 text-center" data-testid="ask-sent" role="status">
            <span className="sal-reveal grid size-14 place-items-center rounded-full bg-brand-50 text-brand-600">
              <Icon name="checkCircle" size={32} />
            </span>
            <p className="max-w-sm text-[0.95rem] leading-relaxed text-ink-soft">{a.sentText}</p>
            <p className="text-sm text-muted">{a.emergency}</p>
            <Button type="button" onClick={close} className="w-full sm:w-auto">
              {a.done}
            </Button>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" data-testid="ask-form">
            <p className="text-[0.95rem] leading-relaxed text-ink-soft">{a.intro}</p>

            <div role="radiogroup" aria-labelledby={topicLabelId} aria-invalid={errors.topic ? true : undefined}>
              <p id={topicLabelId} className="mb-2 text-[0.95rem] font-semibold">
                {a.topic}
              </p>
              <div className="flex flex-wrap gap-2">
                {QUESTION_TOPICS.map((k) => (
                  <label key={k} className="relative">
                    <input
                      type="radio"
                      name="topic"
                      value={k}
                      checked={topic === k}
                      onChange={() => setTopic(k)}
                      className="peer absolute inset-0 cursor-pointer opacity-0"
                      data-testid={`ask-topic-${k}`}
                    />
                    <span className="press inline-flex h-10 items-center rounded-full border border-line-strong bg-white px-4 text-[0.95rem] font-semibold text-ink-soft transition-[background-color,border-color,color] duration-200 peer-checked:border-brand-600 peer-checked:bg-brand-600 peer-checked:text-white peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand-600 hover:border-brand-600">
                      {a.topics[k]}
                    </span>
                  </label>
                ))}
              </div>
              {errors.topic ? <p className="mt-1.5 text-sm font-medium text-accent-700">{errors.topic}</p> : null}
            </div>

            <Textarea
              name="question"
              label={a.question}
              placeholder={a.questionPlaceholder}
              required
              rows={4}
              maxLength={QUESTION_MAX}
              value={question}
              onChange={(ev) => setQuestion(ev.target.value)}
              hint={`${a.questionHint} ${question.length}/${QUESTION_MAX}`}
              error={errors.question}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input name="name" label={a.name} autoComplete="name" maxLength={80} value={name} onChange={(ev) => setName(ev.target.value)} error={errors.name} />
              <Input
                name="phone"
                type="tel"
                inputMode="tel"
                label={a.phone}
                placeholder={t.checkout.phonePlaceholder}
                autoComplete="tel"
                required
                value={phone}
                onChange={(ev) => setPhone(formatPhoneInput(ev.target.value))}
                hint={a.phoneHint}
                error={errors.phone}
              />
            </div>
            <div className="rounded-[var(--radius-lg)] bg-surface p-3.5">
              <Checkbox
                name="consent"
                required
                checked={consent}
                onChange={(ev) => setConsent(ev.target.checked)}
                error={errors.consent}
                data-testid="ask-consent"
                label={
                  <>
                    {before}
                    <Link href={href("/privacy")} target="_blank" className="font-semibold text-brand-700 underline underline-offset-2">
                      {a.consentLink}
                    </Link>
                    {after}
                  </>
                }
              />
            </div>
            {errors.form ? (
              <Notice tone="danger" className="sal-rise">
                {errors.form}
              </Notice>
            ) : null}
            <Button type="submit" size="lg" className="w-full" loading={submitting} data-testid="ask-submit">
              {submitting ? a.submitting : a.submit}
            </Button>
            <p className="text-xs leading-relaxed text-muted">{a.emergency}</p>
          </form>
        )}
      </Modal>
    </>
  );
}
