"use client";
// Pickup desk for the cashier's computer. A USB scanner in keyboard (HID) mode "types" the barcode into the big field
// and usually presses Enter; the page searches on Enter, or by itself once a full barcode (20 digits) has arrived, or
// a moment after 6 digits were typed by hand. Digits are taken from the physical key (KeyboardEvent.code), so a
// Kazakh or Russian keyboard layout does not turn them into letters. Scanning only opens the order: handing it over is
// the separate "Подтвердить выдачу" button, which asks the server to check the code again.
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDateTime, formatKzt, formatPhone } from "@/lib/format";
import { ORDER_STATUS_LABELS_RU } from "@/lib/order-status";
import {
  formatShortCode,
  normalizeScannerInput,
  parsePickupInput,
  PICKUP_ERROR_MESSAGES,
  type PickupErrorCode,
  type PickupIssueResponse,
  type PickupLookupResponse,
  type PickupOrderView,
} from "@/lib/pickup-code";
import { Icon } from "@/components/icons";
import { Spinner } from "@/components/ui/Button";
import { cn } from "@/components/ui/cn";

interface Station {
  id: string;
  label: string;
  code: string;
}

type View =
  | { kind: "idle" }
  | { kind: "loading"; typed: string }
  | { kind: "order"; order: PickupOrderView; code: string }
  | { kind: "error"; error: PickupErrorCode; typed: string; publicId?: string; retryAfterSec?: number; order?: PickupOrderView }
  | { kind: "issued"; order: PickupOrderView; issuedAt: string; issuedBy: string };

const STATION_KEY = "salamat_pickup_station";
const SOUND_KEY = "salamat_pickup_sound";

// Short, quiet tones: confirmation that a scan was read, a lower double tone for a problem, a rising pair when issued.
let audio: AudioContext | null = null;
function tone(kind: "ok" | "error" | "done") {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    const notes: [number, number][] = kind === "ok" ? [[880, 0.07]] : kind === "error" ? [[262, 0.12], [208, 0.16]] : [[660, 0.08], [988, 0.14]];
    let t = audio.currentTime;
    for (const [freq, len] of notes) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + len + 0.02);
      t += len + 0.03;
    }
  } catch {
    /* no sound available */
  }
}

async function post<T>(path: string, body: object): Promise<T | { ok: false; error: PickupErrorCode }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const data = (await res.json().catch(() => null)) as T | null;
    if (data && typeof (data as { ok?: unknown }).ok === "boolean") return data;
    return { ok: false, error: res.status === 401 ? "unauthorized" : "unavailable" };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

export function PickupDesk({ pharmacies }: { pharmacies: Station[] }) {
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const [station, setStation] = useState<string>(pharmacies.length === 1 ? pharmacies[0].id : "");
  const [sound, setSound] = useState(true);
  const [focused, setFocused] = useState(false);
  const [typedLen, setTypedLen] = useState(0);
  const [view, setView] = useState<View>({ kind: "idle" });
  const [issuing, setIssuing] = useState(false);
  const [flash, setFlash] = useState<{ kind: "ok" | "error" | "done"; n: number } | null>(null);

  // Restore the pharmacy chosen on this computer and the sound preference.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STATION_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a per-computer preference once on mount
      if (saved && pharmacies.some((p) => p.id === saved)) setStation(saved);
      if (window.localStorage.getItem(SOUND_KEY) === "off") setSound(false);
    } catch {
      /* storage blocked */
    }
  }, [pharmacies]);

  const focusInput = useCallback(() => input.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    focusInput();
  }, [focusInput, station]);

  const feedback = useCallback(
    (kind: "ok" | "error" | "done") => {
      setFlash((f) => ({ kind, n: (f?.n ?? 0) + 1 }));
      if (sound) tone(kind);
    },
    [sound],
  );

  const lookup = useCallback(
    async (raw: string) => {
      if (timer.current) clearTimeout(timer.current);
      if (busy.current) return;
      const typed = raw.trim();
      if (input.current) input.current.value = "";
      setTypedLen(0);
      const parsed = parsePickupInput(typed);
      if (parsed.kind === "empty") return;
      if (!station) {
        setView({ kind: "error", error: "no_station", typed });
        feedback("error");
        return;
      }
      if (parsed.kind !== "barcode" && parsed.kind !== "short") {
        setView({ kind: "error", error: parsed.kind, typed });
        feedback("error");
        return;
      }
      busy.current = true;
      setView({ kind: "loading", typed });
      const res = await post<PickupLookupResponse>("/api/admin/pickup/lookup", { code: parsed.value, pharmacyId: station });
      busy.current = false;
      if (res.ok) {
        setView({ kind: "order", order: res.order, code: parsed.value });
        feedback(res.order.state === "ready" ? "ok" : "error");
      } else {
        const r = res as Extract<PickupLookupResponse, { ok: false }>;
        setView({ kind: "error", error: r.error, typed: parsed.kind === "short" ? formatShortCode(parsed.value) : "", publicId: r.publicId, retryAfterSec: r.retryAfterSec, order: r.order });
        feedback("error");
      }
      focusInput();
    },
    [station, feedback, focusInput],
  );

  const issue = useCallback(async () => {
    if (view.kind !== "order" || view.order.state !== "ready" || issuing) return;
    setIssuing(true);
    const res = await post<PickupIssueResponse>("/api/admin/pickup/issue", { code: view.code, pharmacyId: station, orderId: view.order.id });
    setIssuing(false);
    if (res.ok) {
      const r = res as Extract<PickupIssueResponse, { ok: true }>;
      setView({ kind: "issued", order: r.order, issuedAt: r.issuedAt, issuedBy: r.issuedBy });
      feedback("done");
    } else {
      const r = res as Extract<PickupIssueResponse, { ok: false }>;
      setView({ kind: "error", error: r.error, typed: view.order.publicId, publicId: r.publicId ?? view.order.publicId, retryAfterSec: r.retryAfterSec, order: r.order });
      feedback("error");
    }
    focusInput();
  }, [view, issuing, station, feedback, focusInput]);

  const onInput = () => {
    const el = input.current;
    if (!el) return;
    // Kazakh layout letters that a scanner may have typed for digits (pasted text, unusual set-ups) become digits.
    if (/[әіңғүұқӘІҢҒҮҰҚ]/.test(el.value)) el.value = el.value.replace(/[әіңғүұқӘІҢҒҮҰҚ]/g, (ch) => normalizeScannerInput(ch));
    const value = el.value;
    setTypedLen(value.replace(/\s/g, "").length);
    if (timer.current) clearTimeout(timer.current);
    const parsed = parsePickupInput(value);
    // A whole barcode has arrived (scanner without Enter): search at once. 6 digits by hand: after a short pause.
    if (parsed.kind === "barcode") timer.current = setTimeout(() => lookup(el.value), 60);
    else if (parsed.kind === "short") timer.current = setTimeout(() => lookup(el.value), 900);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    if (e.key === "Enter" || e.code === "NumpadEnter" || (e.key === "Tab" && el.value.trim())) {
      e.preventDefault();
      void lookup(el.value);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt+keypad entry and shortcuts are left to the system
    const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
    if (m && e.key !== m[1]) {
      // The layout would type a letter or symbol for this digit key: insert the digit itself.
      e.preventDefault();
      const start = el.selectionStart ?? el.value.length;
      el.setRangeText(m[1], start, el.selectionEnd ?? start, "end");
      onInput();
    }
  };

  const changeStation = (id: string) => {
    setStation(id);
    setView({ kind: "idle" });
    try {
      window.localStorage.setItem(STATION_KEY, id);
    } catch {
      /* storage blocked */
    }
  };

  const toggleSound = () => {
    setSound((s) => {
      try {
        window.localStorage.setItem(SOUND_KEY, s ? "off" : "on");
      } catch {
        /* storage blocked */
      }
      return !s;
    });
  };

  const nextOrder = () => {
    setView({ kind: "idle" });
    focusInput();
  };

  const stationLabel = pharmacies.find((p) => p.id === station)?.label;
  const flashCls = flash ? `pickup-flash-${flash.kind}` : "";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        {pharmacies.length > 1 ? (
          <label className="flex min-w-72 flex-1 flex-col gap-1 text-sm font-medium">
            Аптека, в которой вы выдаёте заказы
            <select value={station} onChange={(e) => changeStation(e.target.value)} className="h-11 rounded-[var(--radius-md)] border border-line-strong bg-white px-3 text-base focus:border-brand-600 focus:outline-3 focus:outline-brand-600/25">
              <option value="">— выберите аптеку —</option>
              {pharmacies.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
        ) : (
          <p className="flex-1 text-sm"><span className="text-muted">Аптека выдачи:</span> <b>{stationLabel}</b></p>
        )}
        <button type="button" onClick={toggleSound} aria-pressed={sound} className="inline-flex h-11 items-center gap-2 rounded-[var(--radius-md)] border border-line px-3 text-sm font-medium hover:border-brand-600">
          {sound ? "Звук: вкл." : "Звук: выкл."}
        </button>
      </div>

      <div
        className={cn("relative rounded-[var(--radius-xl)] border-2 bg-white p-5 transition-colors sm:p-6", focused ? "border-brand-600" : "border-line-strong")}
        onClick={focusInput}
      >
        {flash ? <div key={flash.n} aria-hidden="true" className={cn("pointer-events-none absolute -inset-0.5 rounded-[var(--radius-xl)]", flashCls)} /> : null}
        <label htmlFor="pickup-code" className="flex items-center gap-2 text-lg font-bold">
          <Icon name="barcode" size={26} className="text-brand-600" />
          Код заказа
        </label>
        <input
          ref={input}
          id="pickup-code"
          name="pickup-code"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={40}
          disabled={!station}
          onKeyDown={onKeyDown}
          onInput={onInput}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={station ? "Отсканируйте штрихкод или введите 6 цифр" : "Сначала выберите аптеку"}
          aria-describedby="pickup-code-state"
          className="mt-3 h-20 w-full rounded-[var(--radius-lg)] border-2 border-line-strong bg-surface/40 px-5 font-mono text-[2rem] tracking-[0.15em] placeholder:font-sans placeholder:text-lg placeholder:tracking-normal focus:border-brand-600 focus:bg-white focus:outline-4 focus:outline-brand-600/20 disabled:cursor-not-allowed"
        />
        <div id="pickup-code-state" aria-live="polite" className="mt-3 flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {!station ? (
            <span className="text-warn-700">Выберите аптеку выдачи — без неё поиск не работает.</span>
          ) : view.kind === "loading" ? (
            <span className="inline-flex items-center gap-2 text-brand-700"><Spinner /> Ищем заказ…</span>
          ) : focused ? (
            <span className="inline-flex items-center gap-2 text-brand-700">
              <span className="pickup-wait-dot size-2.5 rounded-full bg-brand-600" aria-hidden="true" />
              Ожидание сканирования{typedLen ? ` · введено цифр: ${typedLen}` : ""}
            </span>
          ) : (
            <button type="button" onClick={focusInput} className="font-semibold text-warn-700 underline">
              Поле не активно — нажмите сюда, чтобы сканер вводил код в него
            </button>
          )}
          <button type="button" onClick={() => input.current && lookup(input.current.value)} disabled={!station || view.kind === "loading"} className="ml-auto h-10 rounded-[var(--radius-md)] bg-brand-600 px-4 font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
            Найти
          </button>
        </div>
      </div>

      <ResultPanel view={view} issuing={issuing} onIssue={issue} onNext={nextOrder} />
    </div>
  );
}

function ResultPanel({ view, issuing, onIssue, onNext }: { view: View; issuing: boolean; onIssue: () => void; onNext: () => void }) {
  if (view.kind === "idle" || view.kind === "loading") {
    return (
      <div className="rounded-[var(--radius-xl)] border border-dashed border-line-strong bg-surface/50 px-6 py-10 text-center text-muted">
        {view.kind === "loading" ? "Ищем заказ…" : "Здесь появится заказ после сканирования. Покупатель открывает страницу заказа и нажимает «Показать штрихкод»."}
      </div>
    );
  }
  if (view.kind === "issued") {
    return (
      <section role="status" className="pickup-issued rounded-[var(--radius-xl)] border-2 border-brand-600 bg-brand-50 p-6">
        <p className="flex items-center gap-3 text-2xl font-bold text-brand-800">
          <Icon name="checkCircle" size={36} /> Заказ {view.order.publicId} выдан
        </p>
        <dl className="mt-4 grid gap-2 text-lg sm:grid-cols-[12rem_1fr]">
          <dt className="text-ink-soft">Время выдачи</dt>
          <dd className="font-semibold" data-testid="issued-at">{formatDateTime(view.issuedAt)}</dd>
          <dt className="text-ink-soft">Выдал(а)</dt>
          <dd className="font-semibold">{view.issuedBy}</dd>
          <dt className="text-ink-soft">Аптека</dt>
          <dd>{view.order.pharmacy.address}</dd>
        </dl>
        <p className="mt-4 text-ink-soft">Штрихкод и 6-значный код этого заказа больше не действуют. Можно сканировать следующий заказ.</p>
        <button type="button" onClick={onNext} className="mt-4 h-12 rounded-[var(--radius-md)] border border-brand-600 bg-white px-5 font-semibold text-brand-800 hover:bg-brand-50">
          Следующий заказ
        </button>
      </section>
    );
  }
  if (view.kind === "error") {
    const m = PICKUP_ERROR_MESSAGES[view.error];
    return (
      <div className="flex flex-col gap-4">
        <section role="alert" className="rounded-[var(--radius-xl)] border-2 border-accent-500 bg-accent-50 p-6">
          <p className="flex items-center gap-3 text-2xl font-bold text-accent-700">
            <Icon name="alert" size={32} /> {m.title}
          </p>
          <p className="mt-2 text-lg text-ink">{m.text}</p>
          {view.error === "rate_limited" && view.retryAfterSec ? <p className="mt-1 text-ink-soft">Можно повторить через {Math.ceil(view.retryAfterSec / 60)} мин.</p> : null}
          {view.publicId ? <p className="mt-2 text-ink-soft">Заказ <span className="font-mono font-semibold">{view.publicId}</span></p> : null}
          {view.typed && !view.publicId ? <p className="mt-2 text-sm text-ink-soft">Введено: <span className="font-mono">{view.typed}</span></p> : null}
        </section>
        {view.order ? <OrderCard order={view.order} issuing={false} onIssue={onIssue} /> : null}
      </div>
    );
  }
  return <OrderCard order={view.order} issuing={issuing} onIssue={onIssue} />;
}

const STATUS_TONE: Record<PickupOrderView["status"], string> = {
  NEW: "bg-accent-50 text-accent-700",
  PROCESSING: "bg-warn-50 text-warn-700",
  CONFIRMED: "bg-info-50 text-info-700",
  READY: "bg-brand-600 text-white",
  COMPLETED: "bg-surface text-ink-soft",
  CANCELLED: "bg-surface text-muted",
};

function OrderCard({ order, issuing, onIssue }: { order: PickupOrderView; issuing: boolean; onIssue: () => void }) {
  const rx = order.items.some((i) => i.prescription === "PRESCRIPTION");
  return (
    <section aria-label={`Заказ ${order.publicId}`} className="pickup-order rounded-[var(--radius-xl)] border border-line bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5">
        <div>
          <p className="text-sm text-muted">Заказ</p>
          <p className="font-mono text-3xl font-bold tracking-wide" data-testid="pickup-order-number">{order.publicId}</p>
        </div>
        <span className={cn("rounded-full px-4 py-1.5 text-lg font-bold", STATUS_TONE[order.status])} data-testid="pickup-order-status">
          {ORDER_STATUS_LABELS_RU[order.status]}
        </span>
      </div>

      {order.state === "not_ready" ? (
        <p className="border-b border-line bg-warn-50 px-5 py-3 text-lg font-semibold text-warn-700">Заказ ещё не готов к выдаче. Выдать его можно после статуса «Готова к выдаче».</p>
      ) : order.state === "issued" ? (
        <p className="border-b border-line bg-surface px-5 py-3 text-lg font-semibold text-ink">
          Заказ уже выдан {order.issuedAt ? formatDateTime(order.issuedAt) : ""}{order.issuedBy ? `, выдал(а): ${order.issuedBy}` : ""}. Повторная выдача невозможна.
        </p>
      ) : null}

      <div className="grid gap-5 p-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <h3 className="mb-2 text-lg font-semibold">Состав заказа — сверьте с товаром</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-base">
              <thead className="bg-surface text-left text-xs font-semibold tracking-wide text-muted uppercase">
                <tr>
                  <th scope="col" className="px-3 py-2">Товар</th>
                  <th scope="col" className="px-3 py-2">Артикул</th>
                  <th scope="col" className="px-3 py-2 text-right">Кол-во</th>
                  <th scope="col" className="px-3 py-2 text-right">Цена</th>
                  <th scope="col" className="px-3 py-2 text-right">Сумма</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {order.items.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-2.5 align-top">
                      {i.name}
                      {i.prescription === "PRESCRIPTION" ? <span className="ml-2 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-700">по рецепту</span> : null}
                    </td>
                    <td className="px-3 py-2.5 align-top font-mono text-sm">{i.article ?? "—"}</td>
                    <td className="px-3 py-2.5 text-right align-top text-xl font-bold">{i.quantity}</td>
                    <td className="px-3 py-2.5 text-right align-top whitespace-nowrap">{i.unitPriceKzt !== null ? formatKzt(i.unitPriceKzt) : <span className="text-warn-700">Цена уточняется</span>}</td>
                    <td className="px-3 py-2.5 text-right align-top whitespace-nowrap font-semibold">{i.lineTotalKzt !== null ? formatKzt(i.lineTotalKzt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-right text-lg">
            {order.totalKzt !== null ? <>Итого по подтверждённым ценам: <b className="text-2xl">{formatKzt(order.totalKzt)}</b></> : <span className="text-warn-700">Цена уточняется — сумма не рассчитана</span>}
          </p>
          {order.hasUnpricedItems && order.totalKzt !== null ? <p className="text-right text-sm text-warn-700">Есть позиции с ценой «уточняется» — они не входят в сумму.</p> : null}
          {rx ? <p className="mt-3 rounded-[var(--radius-md)] bg-accent-50 px-3 py-2 font-semibold text-accent-700">В заказе есть рецептурные препараты — проверьте рецепт.</p> : null}
        </div>

        <div className="flex flex-col gap-4">
          <dl className="grid gap-x-3 gap-y-1.5 text-[0.95rem]">
            <dt className="text-muted">Аптека выдачи</dt>
            <dd className="font-semibold">{order.pharmacy.address}</dd>
            <dt className="mt-1 text-muted">Создан</dt>
            <dd>{formatDateTime(order.createdAt)}</dd>
            <dt className="mt-1 text-muted">Подтверждён</dt>
            <dd>{order.confirmedAt ? formatDateTime(order.confirmedAt) : "—"}</dd>
            <dt className="mt-1 text-muted">Готов к выдаче</dt>
            <dd>{order.readyAt ? formatDateTime(order.readyAt) : "—"}</dd>
            <dt className="mt-1 text-muted">Покупатель</dt>
            <dd>
              {order.customer ? (
                <>
                  <span className="block font-semibold">{order.customer.name}</span>
                  <span className="block">{order.customer.phone.startsWith("+") ? formatPhone(order.customer.phone) : order.customer.phone}</span>
                </>
              ) : order.customerHidden === "anonymized" ? (
                <span className="text-muted">Контактные данные обезличены</span>
              ) : (
                <span className="text-muted">Контакты покупателя видны только операторам</span>
              )}
            </dd>
            {order.forOther ? (
              <>
                <dt className="mt-1 text-muted">Получатель</dt>
                <dd data-testid="pickup-recipient">
                  <span className="block font-semibold">Заказ для близкого человека — заберёт другой человек</span>
                  {order.recipient ? (
                    <>
                      <span className="block">{order.recipient.name}</span>
                      <span className="block">{formatPhone(order.recipient.phone)}</span>
                    </>
                  ) : null}
                </dd>
              </>
            ) : null}
            <dt className="mt-1 text-muted">Код введён</dt>
            <dd>{order.via === "barcode" ? "сканированием штрихкода" : "вручную (6 цифр)"}</dd>
          </dl>
          {order.state === "ready" ? (
            <button
              type="button"
              onClick={onIssue}
              disabled={issuing}
              className="pickup-issue-button inline-flex h-16 items-center justify-center gap-3 rounded-[var(--radius-lg)] bg-brand-600 px-6 text-xl font-bold text-white shadow-[var(--shadow-card)] hover:bg-brand-700 focus-visible:outline-4 focus-visible:outline-brand-600/40 disabled:opacity-70"
            >
              {issuing ? <Spinner /> : <Icon name="checkCircle" size={28} />}
              Подтвердить выдачу
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
