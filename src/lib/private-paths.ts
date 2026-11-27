/** Personal pages (cart, checkout, request summaries, favourites, search) of every language, plus admin and API. */
const PERSONAL = ["/cart", "/checkout", "/order/", "/favorites", "/search"];

/** Paths robots.txt keeps out of search engines (Russian pages are unprefixed; Kazakh and English are prefixed). */
export const PRIVATE_PATHS = ["/admin", "/api/", ...PERSONAL, ...["kk", "en"].flatMap((l) => PERSONAL.map((p) => `/${l}${p}`))];
