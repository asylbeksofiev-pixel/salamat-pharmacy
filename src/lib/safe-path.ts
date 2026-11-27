// Redirect targets that come from the browser (e.g. a hidden "back" field) must stay on this site.
// "/\evil.example" or "/\t/evil.example" start with a single slash but browsers and the WHATWG URL parser resolve
// them to another host, so a plain startsWith("/") check is not enough.

const BASE = "https://same-site.invalid";

export function safeLocalPath(raw: string, fallback: string, maxLength = 500): string {
  if (!raw || raw.length > maxLength || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  // Backslashes and control characters (tabs and line breaks are stripped by the URL parser) are never needed here.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return fallback;
  try {
    const u = new URL(raw, BASE);
    if (u.origin !== BASE) return fallback;
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return fallback;
  }
}
