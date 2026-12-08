// Order status as five steps, the way the pharmacy really works: request received → pharmacy confirms → order is
// being prepared → ready for pickup → picked up. Statuses are set by staff in the admin panel and stored in the
// database (OrderEvent); nothing here is simulated. Pickup only: no delivery steps.
// Vertical on phones, horizontal from 640 px. Motion is CSS only and switched off for reduced motion.
import type { Dictionary, Locale } from "@/lib/i18n";
import { fmt } from "@/lib/i18n/config";
import { formatDateTime } from "@/lib/format";
import type { Tracking } from "@/lib/order-tracking";
import { Icon } from "../icons";
import { cn } from "../ui/cn";

export function OrderTracker({ tracking, t, locale }: { tracking: Tracking; t: Dictionary; locale: Locale }) {
  const { steps, cancelled } = tracking;
  const reachedIdx = steps.reduce((acc, s, i) => (s.state !== "upcoming" ? i : acc), 0);
  return (
    <section aria-labelledby="tracking-title" className="rounded-[var(--radius-xl)] border border-line bg-white p-5 shadow-[var(--shadow-card)] sm:p-6" data-testid="order-tracker">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="tracking-title" className="text-lg font-semibold">{t.tracking.stagesTitle}</h2>
        <p className="text-sm text-muted" data-testid="order-updated-at">
          {fmt(t.tracking.updatedAt, { date: formatDateTime(tracking.updatedAt, locale) })}
        </p>
      </div>
      {cancelled ? (
        <p className="mt-3 flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-50 px-3 py-2 font-semibold text-accent-700" role="status">
          <Icon name="xCircle" size={20} className="shrink-0" />
          {t.tracking.cancelled}
        </p>
      ) : null}
      <ol className="mt-5 grid gap-0 sm:grid-cols-5 sm:gap-2">
        {steps.map((s, i) => {
          const label = t.tracking.stages[s.stage];
          const stateText = s.state === "current" ? t.tracking.currentStage : s.state === "done" ? t.tracking.doneStage : t.tracking.upcomingStage;
          const isCancelPoint = cancelled && i === reachedIdx;
          return (
            <li
              key={s.stage}
              className="sal-track-step relative flex gap-3 pb-5 last:pb-0 sm:flex-col sm:items-center sm:gap-2 sm:pb-0 sm:text-center"
              style={{ ["--step-delay" as string]: `${i * 45}ms` }}
              aria-current={s.state === "current" ? "step" : undefined}
              data-testid={`track-${s.stage}`}
              data-state={s.state}
            >
              {/* Connector to the next step: green once the next step is reached. */}
              {i < steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className="absolute top-[2.125rem] bottom-1 left-[0.875rem] w-0.5 rounded-full bg-line sm:top-[0.875rem] sm:right-[calc(-50%+0.75rem)] sm:bottom-auto sm:left-[calc(50%+1.25rem)] sm:h-0.5 sm:w-auto"
                >
                  {i < reachedIdx ? <span className={cn("sal-track-line absolute inset-0 rounded-full", cancelled ? "bg-line-strong" : "bg-brand-500")} style={{ animationDelay: `${80 + i * 90}ms` }} /> : null}
                </span>
              ) : null}
              <span
                className={cn(
                  "sal-track-dot relative z-10 grid size-[1.875rem] shrink-0 place-items-center rounded-full border-2 transition-colors",
                  s.state === "upcoming"
                    ? "border-line-strong bg-white text-muted"
                    : cancelled
                      ? "border-line-strong bg-surface text-ink-soft"
                      : s.state === "current"
                        ? "border-brand-600 bg-white text-brand-700"
                        : "border-brand-600 bg-brand-600 text-white",
                )}
                data-state={cancelled ? "done" : s.state}
              >
                {s.state === "done" && !cancelled ? <Icon name="check" size={16} strokeWidth={2.5} /> : isCancelPoint ? <Icon name="close" size={14} strokeWidth={2.5} /> : <span className={cn("size-2 rounded-full", s.state === "current" ? "bg-brand-600" : "bg-line-strong")} />}
              </span>
              <span className="min-w-0 pt-0.5 sm:pt-0">
                <span className={cn("block text-[0.95rem] leading-snug font-semibold", s.state === "upcoming" ? "text-muted" : "text-ink")}>{label}</span>
                <span className="sr-only">, {stateText}</span>
                {s.at && s.state !== "upcoming" ? <span className="block text-xs text-muted tabular-nums">{formatDateTime(s.at, locale)}</span> : null}
                {s.state === "current" && !cancelled ? <span className="mt-0.5 block text-sm leading-snug text-ink-soft sm:hidden">{t.tracking.hints[s.stage]}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {!cancelled ? (
        <p className="mt-4 hidden rounded-[var(--radius-md)] bg-brand-50/70 px-3 py-2 text-sm text-brand-800 sm:block">
          {t.tracking.hints[steps[reachedIdx]!.stage]}
        </p>
      ) : null}
    </section>
  );
}
