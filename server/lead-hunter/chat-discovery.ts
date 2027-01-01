import { sql } from "drizzle-orm";
import { getDb, createActivityEvent } from "../db";
import { scoreLead } from "./scoring";
import { readJsonResponse } from "./http";

export type RestaurantLeadMarket = { city: string; country: string };

/** Clamp discovery to the caller's actual remaining capacity, including zero. */
export function clampLeadDiscoveryLimit(maximum: number) {
  return Number.isFinite(maximum) ? Math.max(0, Math.min(100, Math.floor(maximum))) : 0;
}

export async function discoverRestaurantLeads(userId: number, markets: RestaurantLeadMarket[], maximum: number) {
  const cap = clampLeadDiscoveryLimit(maximum);
  if (cap === 0) {
    return { requestedMaximum: 0, totalSaved: 0, remainingCapacity: 0, source: "OpenStreetMap / Overpass", markets: [], leads: [], note: "No discovery was run because the campaign has no remaining capacity." };
  }
  const db = await getDb();
  if (!db) throw new Error("Database is not available.");
  let remaining = cap;
  const results: Array<{ city: string; country: string; found: number; saved: number }> = [];
  const savedLeads: Array<{ id: number; name: string; city: string; country: string; phone: string | null; email: string | null; score: number; sourceUrl: string }> = [];

  for (const market of markets.slice(0, 20)) {
    if (remaining < 1) break;
    const geocodeUrl = new URL("https://nominatim.openstreetmap.org/search");
    geocodeUrl.search = new URLSearchParams({ city: market.city, country: market.country, format: "jsonv2", limit: "1" }).toString();
    const geoResponse = await fetch(geocodeUrl, {
      headers: { "User-Agent": "J.A.R.V.I.S Lead Hunter/1.1 (https://jarvis-abs-bbb7.vercel.app)", "Accept": "application/json", "Accept-Language": "en,ar;q=0.9" },
      signal: AbortSignal.timeout(2500),
    });
    console.info("[Lead Hunter] Nominatim response", { city: market.city, status: geoResponse.status, ok: geoResponse.ok });
    const geo = await readJsonResponse<Array<{ boundingbox?: string[] }>>(geoResponse, "Location lookup for " + market.city + ", " + market.country);
    const bounds = geo[0]?.boundingbox?.map(Number);
    if (!bounds || bounds.length !== 4 || bounds.some(value => !Number.isFinite(value))) {
      results.push({ city: market.city, country: market.country, found: 0, saved: 0 });
      continue;
    }
    const [south, north, west, east] = bounds;
    const bbox = `${south},${west},${north},${east}`;
    const query = `[out:json][timeout:18];(nwr["amenity"~"restaurant|cafe"]["name"](${bbox}););out center tags ${Math.min(remaining * 3, 1500)};`;
    const overpassEndpoints = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
    let response: Response | null = null;
    let lastOverpassError: unknown;
    for (const endpoint of overpassEndpoints) {
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "J.A.R.V.I.S Lead Hunter/1.1 (https://jarvis-abs-bbb7.vercel.app)", "Accept": "application/json" },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(3500),
        });
        console.info("[Lead Hunter] Overpass response", { city: market.city, endpoint, status: response.status, ok: response.ok });
        if (response.ok) break;
        if (![403, 406, 429, 502, 503, 504].includes(response.status)) break;
        lastOverpassError = new Error(`Overpass returned HTTP ${response.status}`);
        await new Promise(resolve => setTimeout(resolve, 1100));
      } catch (error) {
        lastOverpassError = error;
        response = null;
      }
    }
    if (!response) throw lastOverpassError instanceof Error ? lastOverpassError : new Error("Overpass request failed.");
    const payload = await readJsonResponse<{ elements?: Array<{ type: string; id: number; tags?: Record<string, string> }> }>(response, "Restaurant map search for " + market.city);
    const candidates = (payload.elements ?? []).filter(item => {
      const tags = item.tags ?? {};
      return Boolean(tags.name) && !tags.website && !tags["contact:website"] && !tags.url &&
        Boolean(tags.phone || tags["contact:phone"] || tags.email || tags["contact:email"]);
    }).slice(0, remaining);
    let saved = 0;
    for (const item of candidates) {
      const tags = item.tags ?? {};
      const phone = tags.phone ?? tags["contact:phone"] ?? null;
      const email = tags.email ?? tags["contact:email"] ?? null;
      const sourceKey = `${item.type}/${item.id}`;
      const sourceUrl = `https://www.openstreetmap.org/${item.type}/${item.id}`;
      const hasArabicName = Boolean(tags["name:ar"]) || /[\u0600-\u06FF]/.test(tags.name);
      const hasEnglishName = Boolean(tags["name:en"]) || /[A-Za-z]/.test(tags.name);
      const languageHint = hasArabicName && hasEnglishName ? "Arabic and English" : hasArabicName ? "Arabic" : hasEnglishName ? "English" : "Needs manual verification";
      const scored = scoreLead({
        hasWebsite: false,
        hasActiveSocial: Boolean(tags.facebook || tags.instagram || tags["contact:facebook"] || tags["contact:instagram"]),
        hasReachableContact: Boolean(phone || email),
        industryFit: true,
        hasAiChat: Boolean(tags.chatbot || tags["contact:chatbot"]),
      });
      if (!scored.qualified) continue;
      const normalizedName = tags.name.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ");
      // Keep chat discovery compatible with the original lead_prospects table.
      // The extra contact_page / qualification_reason / normalized_name columns
      // are added by a later migration and may not exist in every production DB yet.
      const inserted = await db.execute(sql`
        INSERT INTO lead_prospects (
          user_id, source_key, name, category, city, country, website, phone, email,
          source_url, score, status, notes
        ) VALUES (
          ${userId}, ${sourceKey}, ${tags.name.slice(0, 255)}, ${tags.amenity === "cafe" ? "Restaurant · cafe" : "Restaurant · restaurant"},
          ${market.city.slice(0, 120)}, ${market.country.slice(0, 80)}, NULL,
          ${phone?.slice(0, 80) ?? null}, ${email?.slice(0, 320) ?? null},
          ${sourceUrl}, ${scored.score}, 'discovered',
          ${"Discovered via OpenStreetMap. No website tag was present. Public-facing language hint: " + languageHint + ". Verify from the business's own public pages before outreach. Qualification: " + scored.reasons.join("; ")}
        )
        ON CONFLICT (user_id, source_key) DO NOTHING
        RETURNING id, name, city, country, phone, email, score, source_url AS "sourceUrl"
      `);
      const insertedLead = (inserted.rows ?? [])[0] as typeof savedLeads[number] | undefined;
      if (insertedLead) { saved += 1; savedLeads.push(insertedLead); }
      if (saved >= remaining) break;
    }
    remaining = Math.max(0, remaining - saved);
    results.push({ city: market.city, country: market.country, found: candidates.length, saved });
  }
  const totalSaved = cap - remaining;
  await createActivityEvent({
    userId,
    kind: "success",
    message: `Chat Lead Hunter saved ${totalSaved} restaurant prospects across ${results.length} markets.`,
    metadata: JSON.stringify({ maximum: cap, totalSaved, markets: results }),
  });
  return { requestedMaximum: cap, totalSaved, remainingCapacity: remaining, source: "OpenStreetMap / Overpass", markets: results, leads: savedLeads, note: "Saved to the existing Lead Hunter database. No outreach was sent." };
}
