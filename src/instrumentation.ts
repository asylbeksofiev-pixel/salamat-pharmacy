// Server errors as one structured log line each (Vercel runtime logs, filter event:"request_error"). Next.js still
// prints its own error output; this line adds what is needed to find the failing route without personal data:
// no error message (database errors can quote phone numbers or names), no query string, no headers or cookies.
import type { Instrumentation } from "next";
import { logEvent, logPath } from "@/server/log";

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : null;
  logEvent("error", "request_error", {
    path: logPath(request.path),
    method: request.method,
    routeType: context.routeType,
    routePath: context.routePath,
    digest,
    error: err instanceof Error ? err.name : typeof err,
    code: typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code).slice(0, 40) : null,
  });
};
