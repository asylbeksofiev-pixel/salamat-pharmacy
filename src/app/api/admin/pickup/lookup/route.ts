import { lookupPickup } from "@/server/orders/pickup";
import { handlePickupRequest } from "@/server/orders/pickup-api";

/** Pickup desk: finds the order behind a scanned barcode or a typed 6-digit code. Changes nothing. */
export async function POST(req: Request) {
  return handlePickupRequest(req, "pickup_lookup", (user, body) => lookupPickup(user, { code: body.code, stationId: body.pharmacyId }));
}
