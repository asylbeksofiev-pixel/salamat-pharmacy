"use client";
// Scanner check: shows exactly what the scanner "types" (characters, physical keys, Enter or Tab at the end, speed)
// and a test barcode to read from this screen. Nothing is sent to the server.
import { useRef, useState } from "react";
import { Barcode128 } from "@/components/ui/Barcode128";
import { normalizeScannerInput, SCANNER_TEST_BARCODE } from "@/lib/pickup-code";

interface Key {
  key: string;
  code: string;
  t: number;
}

export function ScannerTest() {
  const [keys, setKeys] = useState<Key[]>([]);
  const [done, setDone] = useState<null | { text: string; ending: string; keys: Key[] }>(null);
  const buf = useRef<Key[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const finish = (ending: string) => {
    if (idle.current) clearTimeout(idle.current);
    const text = input.current?.value ?? "";
    setDone({ text, ending, keys: buf.current });
    buf.current = [];
    setKeys([]);
    if (input.current) input.current.value = "";
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      finish(e.key === "Enter" ? (e.code === "NumpadEnter" ? "Enter (цифровой блок)" : "Enter") : "Tab");
      return;
    }
    buf.current = [...buf.current, { key: e.key, code: e.code, t: performance.now() }];
    setKeys(buf.current);
    // A scanner set up without a suffix just stops typing.
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => finish("нет — ни Enter, ни Tab (поиск сработает сам)"), 700);
  };

  const digits = done ? normalizeScannerInput(done.text) : "";
  const span = done && done.keys.length > 1 ? done.keys[done.keys.length - 1].t - done.keys[0].t : 0;
  const perChar = done && done.keys.length > 1 ? span / (done.keys.length - 1) : 0;
  const layoutTrouble = done ? /[^\d]/.test(done.text.replace(/\s/g, "")) && done.keys.some((k) => /^(Digit|Numpad)\d$/.test(k.code)) : false;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="rounded-[var(--radius-lg)] border border-line bg-white p-5">
        <h2 className="font-semibold">Тестовый штрихкод (Code 128)</h2>
        <p className="mt-1 text-sm text-muted">Наведите сканер на экран. Этот код ничего не открывает в разделе «Выдача заказов».</p>
        <div className="mt-4 py-3">
          <Barcode128 value={SCANNER_TEST_BARCODE} height={110} label="Тестовый штрихкод для проверки сканера" maxModulePx={4} />
        </div>
        <p className="text-center font-mono text-sm text-muted">{SCANNER_TEST_BARCODE}</p>
      </div>
      <div className="rounded-[var(--radius-lg)] border border-line bg-white p-5">
        <label htmlFor="scanner-test" className="font-semibold">Поле проверки</label>
        <p className="mt-1 text-sm text-muted">Щёлкните в поле и отсканируйте тестовый штрихкод.</p>
        <input
          ref={input}
          id="scanner-test"
          autoComplete="off"
          spellCheck={false}
          onKeyDown={onKeyDown}
          className="mt-3 h-14 w-full rounded-[var(--radius-md)] border-2 border-line-strong px-3 font-mono text-xl focus:border-brand-600 focus:outline-3 focus:outline-brand-600/25"
        />
        <p className="mt-2 text-sm text-muted" aria-live="polite">{keys.length ? `Нажатий клавиш: ${keys.length}` : "Ожидание…"}</p>
        {done ? (
          <dl className="mt-3 grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[13rem_1fr]" data-testid="scanner-result">
            <dt className="text-muted">Получено</dt>
            <dd className="font-mono break-all">{done.text || "—"}</dd>
            <dt className="text-muted">Цифры совпадают с кодом</dt>
            <dd className={digits === SCANNER_TEST_BARCODE ? "font-semibold text-brand-700" : "font-semibold text-accent-700"}>{digits === SCANNER_TEST_BARCODE ? "да" : "нет"}</dd>
            <dt className="text-muted">Клавиша в конце</dt>
            <dd className="font-semibold">{done.ending}</dd>
            <dt className="text-muted">Скорость ввода</dt>
            <dd>{perChar ? `${perChar.toFixed(1)} мс на символ — ${perChar < 35 ? "похоже на сканер" : "похоже на ручной ввод"}` : "—"}</dd>
            <dt className="text-muted">Клавиши (первые 6)</dt>
            <dd className="font-mono text-xs break-all">{done.keys.slice(0, 6).map((k) => `${k.key}/${k.code}`).join("  ") || "—"}</dd>
          </dl>
        ) : null}
        {layoutTrouble ? (
          <p className="mt-3 rounded-[var(--radius-md)] bg-warn-50 p-3 text-sm text-warn-700">
            Сканер ввёл буквы или знаки вместо цифр — так бывает при казахской или другой раскладке. Страница «Выдача заказов» это учитывает
            и читает цифры по клавишам, но в других программах лучше включить в сканере режим цифрового блока (Numpad) или переключить
            раскладку на английскую.
          </p>
        ) : null}
      </div>
    </div>
  );
}
