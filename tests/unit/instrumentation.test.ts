import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestError } from "@/instrumentation";

describe("server error reports in the logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs the route, kind and digest, but not the message, query string or record numbers", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
    const err = Object.assign(new Error('Unique constraint failed: customerPhone "+77011234567"'), { digest: "123456" });
    await onRequestError(
      err,
      { path: "/order/success/S-ABCD-EFGH?phone=87011234567", method: "GET", headers: { cookie: "salamat_order_x=secret" } },
      { routerKind: "App Router", routePath: "/[locale]/order/success/[publicId]", routeType: "render", renderSource: "server-rendering", revalidateReason: undefined },
    );
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0]);
    expect(entry).toMatchObject({ level: "error", event: "request_error", path: "/order/success/:id", method: "GET", routeType: "render", routePath: "/[locale]/order/success/[publicId]", digest: "123456", error: "Error" });
    expect(lines[0]).not.toContain("7011234567");
    expect(lines[0]).not.toContain("secret");
    expect(lines[0]).not.toContain("S-ABCD");
  });
});
