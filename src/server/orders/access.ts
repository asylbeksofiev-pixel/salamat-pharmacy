// Who may see a request summary on /order/success/[publicId]: only the browser that submitted it. /api/orders sets a
// cookie holding an HMAC of the request number; a cookie anyone can make up (any value under the right name) is not
// enough, because the request number alone is not a secret (it is read out over the phone, shown in e-mails).
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { serverSecret } from "../secret";

export function orderViewToken(publicId: string): string {
  return createHmac("sha256", serverSecret()).update(`order-view:${publicId}`).digest("base64url");
}

export function canViewOrder(publicId: string, cookieValue: string | undefined): boolean {
  if (!cookieValue) return false;
  const expected = Buffer.from(orderViewToken(publicId));
  const got = Buffer.from(cookieValue);
  return got.length === expected.length && timingSafeEqual(got, expected);
}
