// "The visitor already saw the pharmacy prompt" flag. It holds no address and no pharmacy: only that the
// first-visit dialog was shown and closed. The chosen pharmacy itself lives in the salamat_pharmacy cookie (the server
// needs it to render prices), so a browser without usable localStorage still keeps the choice.
// Storage can be missing or throw (private mode, blocked site data): then sessionStorage is tried, then plain memory
// for this page session, so the dialog never reopens on every click and never breaks the page.
const KEY = "salamat_pharmacy_prompt";

let memory = false;

function read(get: () => Storage): boolean {
  try {
    return get().getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function pharmacyPromptSeen(): boolean {
  return memory || read(() => localStorage) || read(() => sessionStorage);
}

export function rememberPharmacyPromptSeen(): void {
  memory = true;
  try {
    localStorage.setItem(KEY, "1");
    return;
  } catch {
    // fall through to sessionStorage
  }
  try {
    sessionStorage.setItem(KEY, "1");
  } catch {
    // memory only
  }
}

/** For tests. */
export function resetPharmacyPromptMemory(): void {
  memory = false;
}

export const PHARMACY_PROMPT_KEY = KEY;
