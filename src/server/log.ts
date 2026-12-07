// Structured server logs without personal data. Vercel keeps function output (runtime logs); every line is one JSON
// object with an "event" field, so failures can be filtered and alerted on (e.g. event:"order_notify_failed").
// Never pass names, phones, comments, addresses, search text, cookies or full error messages from user input here.
import "server-only";

const ID_SEGMENT = /^(S-[2-9A-Z]{4}-[2-9A-Z]{4}|c[a-z0-9]{19,30})$/;

/** Path for logs: no query string (search terms, addresses), request numbers and record ids replaced by ":id". */
export function logPath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] || "/";
  return bare
    .split("/")
    .map((s) => (ID_SEGMENT.test(s) ? ":id" : s))
    .join("/");
}

type Field = string | number | boolean | null | undefined;

export function logEvent(level: "info" | "warn" | "error", event: string, fields: Record<string, Field> = {}): void {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
