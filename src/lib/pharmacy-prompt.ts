// When the pharmacy dialog may open by itself.
//
// One timestamp is kept: the last time the dialog was shown automatically, moved forward again when that dialog is
// closed or confirmed. The dialog opens by itself only when there is no timestamp yet (first visit) or it is at least
// PROMPT_INTERVAL_MS old. Page navigation and reloads read the same value, so they do not restart the hour.
//
// The value holds no address and no pharmacy. The chosen pharmacy lives separately, in the salamat_pharmacy cookie
// (the server needs it for prices), so clearing this value never clears the choice and the other way round.
// Storage can be missing or throw (private mode, blocked site data): then sessionStorage is tried, then plain memory
// for this page, so the dialog never reopens on every click and never breaks the page.
const KEY = "salamat_pharmacy_prompt_at";

export const PROMPT_INTERVAL_MS = 60 * 60 * 1000;

let memory: number | null = null;

function parse(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function read(get: () => Storage): number | null {
  try {
    return parse(get().getItem(KEY));
  } catch {
    return null;
  }
}

/** The last automatic show (ms since epoch), or null when the dialog never opened by itself in this browser. */
export function lastPromptAt(): number | null {
  const values = [memory, read(() => localStorage), read(() => sessionStorage)].filter((v): v is number => v !== null);
  return values.length ? Math.max(...values) : null;
}

/**
 * True when the dialog may open by itself now: never shown, or shown at least an hour ago.
 * A time far in the future (the device clock was moved back by more than the interval) is not trusted, so a wrong
 * clock cannot hide the dialog for days.
 */
export function promptDue(now: number = Date.now()): boolean {
  const last = lastPromptAt();
  if (last === null) return true;
  if (last - now > PROMPT_INTERVAL_MS) return true;
  return now - last >= PROMPT_INTERVAL_MS;
}

/** Remember an automatic show (or the closing of an automatically shown dialog). */
export function rememberPrompt(now: number = Date.now()): void {
  memory = now;
  const value = String(now);
  try {
    localStorage.setItem(KEY, value);
    return;
  } catch {
    // fall through to sessionStorage
  }
  try {
    sessionStorage.setItem(KEY, value);
  } catch {
    // memory only
  }
}

/** For tests. */
export function resetPharmacyPromptMemory(): void {
  memory = null;
}

export const PHARMACY_PROMPT_KEY = KEY;
