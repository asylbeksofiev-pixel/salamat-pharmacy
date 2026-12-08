import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db";
import { addressOutsideArea, geocodeCandidates, geocoderProvider, GeocoderUnavailableError, inArea, type GeoPoint } from "@/server/geocode";
import { memoryRateLimit } from "@/server/rate-limit";
import { clientIpFrom, hashIdentifier, isSameOrigin, readJsonLimited } from "@/server/request";
import { distanceKm } from "@/lib/geo";

const body = z.object({
  address: z.string().trim().min(3).max(160),
  locale: z.enum(["ru", "kk", "en"]).default("ru"),
  /** Coordinates of an address suggestion the visitor picked (from /api/pharmacy/address-suggest). */
  point: z.object({ lat: z.number().finite(), lng: z.number().finite() }).optional(),
  /** Yandex object URI of a picked suggestion: the geocoder resolves exactly that object. */
  uri: z.string().startsWith("ymapsbm1://").max(500).optional(),
});

/**
 * Nearest pharmacies to an address typed by the visitor. The address is geocoded on the server (the key stays
 * here) and sent in the request body, not the URL; it is not logged or stored. Distances are straight-line
 * distances between coordinates (haversine), nearest first. A picked suggestion or a chosen address already has
 * coordinates: then the geocoder is not called again (the point must lie in Astana and its suburbs). When the address
 * matches several different places, the answer is `choices` instead of results.
 */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!memoryRateLimit(`nearest:${hashIdentifier(clientIpFrom(req.headers))}`, 12, 60)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const raw = await readJsonLimited(req, 4096);
  if (!raw.ok) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const parsed = body.safeParse(raw.value);
  if (!parsed.success) return NextResponse.json({ error: "too_short" }, { status: 400 });
  try {
    const given = parsed.data.point;
    if (given && !inArea(given.lat, given.lng)) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const found: GeoPoint[] = given ? [{ ...given, label: parsed.data.address }] : await geocodeCandidates(parsed.data.address.slice(0, 120), parsed.data.locale, parsed.data.uri);
    if (!found.length) {
      // Say "outside the service area" only for a precise place in Kazakhstan that is not in Astana or its suburbs.
      const outside = !given && (await addressOutsideArea(parsed.data.address, parsed.data.locale));
      return NextResponse.json({ error: outside ? "outside_area" : "not_found" }, { status: 404 });
    }
    // Several different places match: the visitor chooses one (it comes back as `point`), no distances are guessed.
    if (found.length > 1) {
      return NextResponse.json(
        { choices: found.map((c) => ({ label: c.label, point: { lat: c.lat, lng: c.lng } })), provider: geocoderProvider() },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    const point = found[0];
    const pharmacies = await prisma.pharmacy.findMany({
      where: { isActive: true, latitude: { not: null }, longitude: { not: null }, city: { isActive: true } },
      select: { id: true, latitude: true, longitude: true },
    });
    const results = pharmacies
      .map((p) => ({ id: p.id, km: distanceKm(point, { lat: Number(p.latitude), lng: Number(p.longitude) }) }))
      .sort((a, b) => a.km - b.km)
      .map((r) => ({ id: r.id, km: Math.round(r.km * 100) / 100 }));
    return NextResponse.json(
      { point: { lat: point.lat, lng: point.lng }, label: point.label, provider: geocoderProvider(), results },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    // No address in the log — only the kind of failure.
    console.error("nearest pharmacy lookup failed", e instanceof GeocoderUnavailableError ? `geocoder: ${e.message}` : (e as Error).name);
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
