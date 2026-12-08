import { issuePickup } from "@/server/orders/pickup";
import { handlePickupRequest } from "@/server/orders/pickup-api";

/** Pickup desk: the cashier checked the items and confirms the order was handed over. */
export async function POST(req: Request) {
  return handlePickupRequest(req, "pickup_issue", (user, body) =>
    body.orderId ? issuePickup(user, { code: body.code, stationId: body.pharmacyId, orderId: body.orderId }) : Promise.resolve({ ok: false as const, error: "changed" as const }),
  );
}
