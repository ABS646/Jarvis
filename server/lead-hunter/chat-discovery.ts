import { sql } from "drizzle-orm";
import { getDb, createActivityEvent, isConfiguredPlatformOwner, getEnvironmentSecret } from "../db";
import { decryptSecret } from "../connectors";
import { reserveExternalProviderUsage, settleExternalProviderUsage } from "../provider-usage";
import { scoreLead } from "./scoring";
import { readJsonResponse } from "./http";

export type RestaurantLeadMarket = {
  city: string;
  country: string;
  category?: "all" | "shop" | "office" | "amenity" | "craft";
};

export const LEAD_CITY_DEADLINE_MS = 42_000;
const NOMINATIM_TIMEOUT_MS = 8_000;
const OVERPASS_TIMEOUT_MS = 13_000;
const AMENITY_FILTER = "restaurant|cafe|fast_food|clinic|pharmacy|bank|fuel|car_rental|car_wash|laundry|barber|hairdresser|dentist|doctors|hospital|veterinary";

/** Clamp discovery to the caller's actual remaining capacity, including zero. */
export function clampLeadDiscoveryLimit(maximum: number) {
  return Number.isFinite(maximum) ? Math.max(0, Math.min(100, Math.floor(maximum))) : 0;
}

export function leadMarketSelectors(category: RestaurantLeadMarket["category"] = "all") {
  if (category === "shop" || category === "office" || category === "craft") return [`["${category}"]`];
  if (category === "amenity") return [`["amenity"~"${AMENITY_FILTER}"]`];
  return ['["shop"]', '["office"]', '["craft"]', `["amenity"~"${AMENITY_FILTER}"]`];
}

export function isNoWebsiteLeadCandidate(tags: Record<string, string> | undefined) {
  if (!tags?.name?.trim()) return false;
  return !tags.website?.trim() && !tags["contact:website"]?.trim() && !tags.url?.trim();
}

function shortError(error: unknown, fallback: string) {
  return (error instanceof Error ? error.message : fallback).replace(/\s+/g, " ").slice(0, 700);
}

type ApifyPlace = {
  placeId?: string;
  title?: string;
  categoryName?: string;
  city?: string;
  countryCode?: string;
  country?: string;
  website?: string;
  phone?: string;
  email?: string;
  url?: string;
  facebook?: string;
  instagram?: string;
};

async function hasPaidApifyEntitlement(userId: number, db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  if (await isConfiguredPlatformOwner(userId).catch(() => false)) return true;
  const result = await db.execute(sql`
    SELECT plan_key, status FROM billing_subscriptions
    WHERE user_id = ${userId} LIMIT 1
  `);
  const subscription = (result.rows ?? [])[0] as { plan_key?: string; status?: string } | undefined;
  return ["pro", "ultra", "max"].includes(subscription?.plan_key ?? "") && ["active", "non_renewing"].includes(subscription?.status ?? "");
}

async function reserveApifyBudget(userId: number, db: NonNullable<Awaited<ReturnType<typeof getDb>>>, maximumChargeUsd: number, idempotencyKey: string) {
  const configuredBudget = Number(process.env.APIFY_GLOBAL_BUDGET_USD ?? "1.50");
  if (!Number.isFinite(configuredBudget) || configuredBudget <= 0 ||
      !Number.isFinite(maximumChargeUsd) || maximumChargeUsd <= 0) return null;
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('jarvis_apify_global_budget'))`);
    const totals = await tx.execute(sql`
      SELECT COALESCE(SUM(CASE WHEN actual_usd IS NULL THEN reserved_usd ELSE actual_usd END), 0)::numeric AS committed
      FROM apify_usage_ledger WHERE status IN ('reserved', 'completed', 'unknown')
    `);
    const committed = Number((totals.rows ?? [])[0]?.committed ?? 0);
    const remaining = Math.max(0, configuredBudget - committed);
    const reserveUsd = Math.min(remaining, maximumChargeUsd, 1.50);
    if (reserveUsd < 0.01) return null;
    const inserted = await tx.execute(sql`
      INSERT INTO apify_usage_ledger (user_id, reserved_usd, status, idempotency_key)
      VALUES (${userId}, ${reserveUsd}, 'reserved', ${idempotencyKey})
      ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id
    `);
    const id = Number((inserted.rows ?? [])[0]?.id);
    if (!Number.isSafeInteger(id)) throw new Error("An Apify run for this user and city has already been submitted today. Check the existing Lead Hunter results before retrying.");
    return { id, reserveUsd };
  });
}

async function settleApifyBudget(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  reservationId: number,
  actualUsd: number | null,
  status: "completed" | "unknown",
) {
  await db.execute(sql`
    UPDATE apify_usage_ledger
    SET actual_usd = ${actualUsd}, status = ${status}, updated_at = now()
    WHERE id = ${reservationId} AND status = 'reserved'
  `);
}

async function discoverWithApify(userId: number, market: RestaurantLeadMarket, cap: number, db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  const secret = await getEnvironmentSecret("APIFY_API_TOKEN", userId);
  if (!secret?.encryptedValue) throw new Error("Add APIFY_API_TOKEN to your API Vault before using Apify Lead Hunter.");
  const token = decryptSecret(secret.encryptedValue);
  if (!token) throw new Error("The saved Apify API Vault credential could not be decrypted.");

  const api = "https://api.apify.com/v2";
  const headers = { Authorization: "Bearer " + token, Accept: "application/json" };
  const actorResponse = await fetch(api + "/acts/compass~crawler-google-places", {
    headers, signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  if (!actorResponse.ok) throw new Error("Apify could not read Google Maps Actor pricing (HTTP " + actorResponse.status + ").");
  const actorPayload = await actorResponse.json() as { data?: { pricingInfo?: {
    pricingModel?: string; pricePerUnitUsd?: number; tieredPricing?: Record<string, { tieredPricePerUnitUsd?: number }>;
  } } };
  const pricing = actorPayload.data?.pricingInfo;
  if (pricing?.pricingModel !== "PRICE_PER_DATASET_ITEM") {
    throw new Error("Apify Google Maps Actor pricing is not a supported per-dataset-item model. Paid discovery is blocked until its price can be bounded.");
  }
  const unitPrice = Number(pricing.pricePerUnitUsd ?? pricing.tieredPricing?.BRONZE?.tieredPricePerUnitUsd);
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error("Apify did not return a verifiable per-item price for the selected Actor. Paid discovery is blocked.");
  }
  const searchTerm = market.category === "shop" ? "shops"
    : market.category === "office" ? "offices"
      : market.category === "craft" ? "craft businesses"
        : market.category === "amenity" ? "restaurants and cafes"
          : "restaurants and cafes";
  const maxItems = Math.min(cap, 25);
  const maximumChargeUsd = unitPrice * maxItems;
  if (!Number.isFinite(maximumChargeUsd) || maximumChargeUsd <= 0 || maximumChargeUsd > 100) {
    throw new Error("Apify's maximum item price exceeds the safe per-run billing limit.");
  }
  const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const idempotencyKey = ("lead-hunter:" + userId + ":" + market.city.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ":" + market.country.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ":" + (market.category ?? "all") + ":" + dayKey).slice(0, 191);
  const reservation = await reserveApifyBudget(userId, db, maximumChargeUsd, idempotencyKey);
  if (!reservation) return null;

  let usageReservation: Awaited<ReturnType<typeof reserveExternalProviderUsage>>;
  try {
    usageReservation = await reserveExternalProviderUsage({
      userId, provider: "apify", model: "compass/crawler-google-places",
      maximumCostUsd: reservation.reserveUsd,
      ownerExempt: await isConfiguredPlatformOwner(userId).catch(() => false),
    });
  } catch (error) {
    await settleApifyBudget(db, reservation.id, 0, "unknown");
    throw error;
  }

  let response: Response;
  try {
    response = await fetch(
      api + "/acts/compass~crawler-google-places/runs?waitForFinish=25&maxTotalChargeUsd=" + reservation.reserveUsd + "&maxItems=" + maxItems,
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          searchStringsArray: [searchTerm],
          locationQuery: market.city + ", " + market.country,
          maxCrawledPlacesPerSearch: maxItems,
          language: "en",
          scrapeSocialMediaProfiles: { facebooks: false, instagrams: false, youtubes: false, tiktoks: false, twitters: false },
          maximumLeadsEnrichmentRecords: 0,
          maxCompetitorsToAnalyze: 0,
        }),
        signal: AbortSignal.timeout(27_000),
        redirect: "error",
      },
    );
  } catch {
    await settleApifyBudget(db, reservation.id, null, "unknown");
    throw new Error("Apify run submission timed out or lost its connection. The full customer and platform reservations remain held to prevent a duplicate paid run.");
  }
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) {
      await settleExternalProviderUsage(usageReservation.id, 0, "failed");
      await settleApifyBudget(db, reservation.id, 0, "unknown");
    } else {
      await settleApifyBudget(db, reservation.id, null, "unknown");
    }
    throw new Error("Apify Actor returned HTTP " + response.status + ". " + (response.status >= 500 ? "The run may have started; its reservation remains held." : "No run was accepted and the reservation was released."));
  }

  const runPayload = await response.json() as { data?: { id?: string; status?: string; defaultDatasetId?: string; usageTotalUsd?: number | null } };
  const run = runPayload.data;
  if (!run?.id) {
    await settleApifyBudget(db, reservation.id, null, "unknown");
    throw new Error("Apify did not return a run ID. The reservation remains held for reconciliation.");
  }
  if (run.status !== "SUCCEEDED" || !run.defaultDatasetId) {
    const actual = run.usageTotalUsd;
    if (typeof actual === "number" && Number.isFinite(actual) && actual >= 0) {
      await settleExternalProviderUsage(usageReservation.id, actual, "failed");
      await settleApifyBudget(db, reservation.id, actual, "completed");
    } else {
      await settleApifyBudget(db, reservation.id, null, "unknown");
    }
    throw new Error("Apify run " + run.id + " did not complete successfully (status: " + String(run.status ?? "unknown") + "). " +
      (typeof actual === "number" ? "Actual provider usage was settled." : "The full reservation remains held because Apify did not report final usage."));
  }
  if (typeof run.usageTotalUsd !== "number" || !Number.isFinite(run.usageTotalUsd) || run.usageTotalUsd < 0) {
    await settleApifyBudget(db, reservation.id, null, "unknown");
    throw new Error("Apify completed but did not return usageTotalUsd. The full reservation remains held for reconciliation; no unpriced refund was issued.");
  }
  await settleExternalProviderUsage(usageReservation.id, run.usageTotalUsd, "succeeded");
  await settleApifyBudget(db, reservation.id, run.usageTotalUsd, "completed");

  const datasetResponse = await fetch(
    api + "/datasets/" + encodeURIComponent(run.defaultDatasetId) + "/items?limit=" + cap + "&clean=true",
    { headers, signal: AbortSignal.timeout(8_000), redirect: "error" },
  );
  if (!datasetResponse.ok) throw new Error("Apify run completed and was billed, but its dataset request failed (HTTP " + datasetResponse.status + ").");
  const places = await datasetResponse.json() as ApifyPlace[];
  const candidates = places.filter(place => place.title?.trim() && !place.website?.trim());
  const leads: Array<{ id: number; name: string; city: string; country: string; phone: string | null; email: string | null; score: number; sourceUrl: string }> = [];
  for (const place of candidates) {
    if (leads.length >= cap) break;
    const name = place.title!.trim();
    const phone = place.phone?.trim() || null;
    const email = place.email?.trim() || null;
    const sourceUrl = place.url?.trim() || "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(name + ", " + market.city);
    const sourceKey = ("apify/google-maps/" + (place.placeId?.trim() || sourceUrl || (name + "/" + market.city).toLowerCase())).slice(0, 240);
    const scored = scoreLead({ hasWebsite: false, hasActiveSocial: Boolean(place.facebook || place.instagram), hasReachableContact: Boolean(phone || email), industryFit: true, hasAiChat: false });
    if (!scored.qualified) continue;
    const inserted = await db.execute(sql`
      INSERT INTO lead_prospects (user_id, source_key, name, category, city, country, website, phone, email, source_url, score, status, notes)
      VALUES (${userId}, ${sourceKey}, ${name.slice(0, 255)}, ${(place.categoryName || "Business").slice(0, 120)},
        ${(place.city || market.city).slice(0, 120)}, ${(place.country || market.country).slice(0, 80)}, NULL,
        ${phone?.slice(0, 80) ?? null}, ${email?.slice(0, 320) ?? null}, ${sourceUrl.slice(0, 2000)},
        ${scored.score}, 'discovered', ${"Discovered via Apify Google Maps. No public website was returned. " + scored.reasons.join("; ")})
      ON CONFLICT (user_id, source_key) DO NOTHING
      RETURNING id, name, city, country, phone, email, score, source_url AS "sourceUrl"
    `);
    const lead = (inserted.rows ?? [])[0] as typeof leads[number] | undefined;
    if (lead) leads.push(lead);
  }
  return {
    requestedMaximum: cap, totalSaved: leads.length, remainingCapacity: Math.max(0, cap - leads.length),
    source: "Apify Google Maps",
    markets: [{ city: market.city, country: market.country, found: candidates.length, examined: candidates.length, saved: leads.length }],
    leads, error: null,
    note: "Saved immediately to the Lead Hunter database. Apify usage was settled from its reported run cost. No outreach was sent.",
  };
}

export async function discoverRestaurantLeads(userId: number, markets: RestaurantLeadMarket[], maximum: number) {
  const cap = clampLeadDiscoveryLimit(maximum);
  if (cap === 0) {
    return { requestedMaximum: 0, totalSaved: 0, remainingCapacity: 0, source: "OpenStreetMap / Overpass", markets: [], leads: [], error: null, note: "No discovery was run because the campaign has no remaining capacity." };
  }
  if (markets.length !== 1) throw new Error("Lead Hunter processes exactly one city per request.");
  const market = markets[0];
  const startedAt = Date.now();
  const deadline = startedAt + LEAD_CITY_DEADLINE_MS;
  const remainingMs = () => deadline - Date.now();
  const db = await getDb();
  if (!db) throw new Error("Database is not available.");

  if (await hasPaidApifyEntitlement(userId, db)) {
    try {
      const apifyResult = await discoverWithApify(userId, market, cap, db);
      if (apifyResult && apifyResult.totalSaved > 0) {
        await createActivityEvent({
          userId,
          kind: "success",
          message: `Lead Hunter saved ${apifyResult.totalSaved} no-website prospects from Apify in ${market.city}, ${market.country}.`,
          metadata: JSON.stringify({ maximum: cap, source: apifyResult.source, ...apifyResult.markets[0] }),
        }).catch(error => console.error("[Lead Hunter] Activity record failed", shortError(error, "activity write failed")));
        return apifyResult;
      }
    } catch (error) {
      const message = shortError(error, "Apify discovery failed");
      await createActivityEvent({ userId, kind: "error", message: "Apify Lead Hunter failed: " + message, metadata: JSON.stringify({ source: "Apify Google Maps", city: market.city, country: market.country }) }).catch(() => undefined);
      throw new Error("Apify Lead Hunter failed: " + message);
    }
  }

  const geocodeUrl = new URL("https://nominatim.openstreetmap.org/search");
  geocodeUrl.search = new URLSearchParams({ city: market.city, country: market.country, format: "jsonv2", limit: "1" }).toString();
  let geoResponse: Response;
  try {
    geoResponse = await fetch(geocodeUrl, {
      headers: {
        "User-Agent": "J.A.R.V.I.S Lead Hunter/1.2 (https://jarvis-abs-bbb7.vercel.app)",
        "Accept": "application/json",
        "Accept-Language": "en,ar;q=0.9",
      },
      signal: AbortSignal.timeout(Math.min(NOMINATIM_TIMEOUT_MS, Math.max(1000, remainingMs()))),
    });
  } catch (error) {
    throw new Error(`Location lookup for ${market.city}, ${market.country} failed: ${shortError(error, "Nominatim request failed")}.`);
  }
  const geo = await readJsonResponse<Array<{ boundingbox?: string[] }>>(geoResponse, `Location lookup for ${market.city}, ${market.country}`);
  const bounds = geo[0]?.boundingbox?.map(Number);
  if (!bounds || bounds.length !== 4 || bounds.some(value => !Number.isFinite(value))) {
    throw new Error(`Nominatim could not locate ${market.city}, ${market.country}. Check the city spelling or choose a nearby city.`);
  }

  const [south, north, west, east] = bounds;
  const bbox = `${south},${west},${north},${east}`;
  const selectors = leadMarketSelectors(market.category);
  const clauses = selectors.map(selector => `nwr["name"]${selector}(${bbox});`).join("\n");
  // Fetch a wider candidate set because many OSM businesses have a website tag or
  // are already saved. This is still capped to protect provider load and function time.
  const candidateLimit = Math.min(Math.max(cap * 20, 100), 1500);
  const query = `[out:json][timeout:12];(${clauses});out center tags ${candidateLimit};`;
  const endpoints = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
  type OverpassPayload = { elements?: Array<{ type: string; id: number; tags?: Record<string, string> }> };
  let payload: OverpassPayload | null = null;
  let lastError: unknown = null;

  for (const endpoint of endpoints) {
    const budget = Math.min(OVERPASS_TIMEOUT_MS, remainingMs() - 1000);
    if (budget < 1500) throw new Error(`Lead Hunter stopped before the Vercel safety deadline while searching ${market.city}. ${shortError(lastError, "The public map provider did not respond in time")}.`);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "J.A.R.V.I.S Lead Hunter/1.2 (https://jarvis-abs-bbb7.vercel.app)",
          "Accept": "application/json",
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(budget),
      });
      if (!response.ok) {
        const detail = (await response.text()).replace(/\s+/g, " ").trim().slice(0, 180);
        lastError = new Error(`Overpass returned HTTP ${response.status}${detail ? `: ${detail}` : ""}.`);
        if (![403, 406, 429, 502, 503, 504].includes(response.status)) break;
        continue;
      }
      payload = await readJsonResponse<OverpassPayload>(response, `Business search for ${market.city}, ${market.country}`);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!payload) {
    throw new Error(`Business search for ${market.city}, ${market.country} failed: ${shortError(lastError, "Both OpenStreetMap Overpass endpoints failed")}.`);
  }

  const candidates = (payload.elements ?? []).filter(item => {
    // Do not require a phone/email here: that discarded many otherwise valid
    // no-website businesses and made the visible result remain at zero.
    return isNoWebsiteLeadCandidate(item.tags);
  });
  const savedLeads: Array<{ id: number; name: string; city: string; country: string; phone: string | null; email: string | null; score: number; sourceUrl: string }> = [];
  let examined = 0;
  let cityError: string | null = null;

  for (const item of candidates) {
    if (savedLeads.length >= cap) break;
    if (remainingMs() < 1000) { cityError = `Lead Hunter reached its ${LEAD_CITY_DEADLINE_MS / 1000}-second safety deadline in ${market.city}. ${savedLeads.length} leads were already saved; retrying will safely skip duplicates.`; break; }
    examined++;
    const tags = item.tags ?? {};
    const phone = tags.phone ?? tags["contact:phone"] ?? null;
    const email = tags.email ?? tags["contact:email"] ?? null;
    const sourceKey = `${item.type}/${item.id}`;
    const sourceUrl = `https://www.openstreetmap.org/${item.type}/${item.id}`;
    const scored = scoreLead({
      hasWebsite: false,
      hasActiveSocial: Boolean(tags.facebook || tags.instagram || tags["contact:facebook"] || tags["contact:instagram"] || tags["contact:twitter"]),
      hasReachableContact: Boolean(phone || email),
      industryFit: true,
      hasAiChat: Boolean(tags["ai:chat"] || tags.chatbot || tags["contact:chatbot"]),
    });
    if (!scored.qualified) continue;
    const normalizedName = tags.name.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ");
    try {
      const inserted = await db.execute(sql`
        INSERT INTO lead_prospects (
          user_id, source_key, name, category, city, country, website, phone, email,
          source_url, score, status, notes
        ) VALUES (
          ${userId}, ${sourceKey}, ${tags.name.trim().slice(0, 255)},
          ${tags.amenity === "cafe" ? "Restaurant · cafe" : tags.amenity ? "Service · " + tags.amenity : tags.shop ? "Shop · " + tags.shop : tags.office ? "Office · " + tags.office : tags.craft ? "Craft · " + tags.craft : "Business"},
          ${market.city.slice(0, 120)}, ${market.country.slice(0, 80)}, NULL,
          ${phone?.slice(0, 80) ?? null}, ${email?.slice(0, 320) ?? null},
          ${sourceUrl}, ${scored.score}, 'discovered',
          ${"Discovered via OpenStreetMap. No website tag was present. " + scored.reasons.join("; ")}
        )
        ON CONFLICT (user_id, source_key) DO NOTHING
        RETURNING id, name, city, country, phone, email, score, source_url AS "sourceUrl"
      `);
      const lead = (inserted.rows ?? [])[0] as typeof savedLeads[number] | undefined;
      if (lead) savedLeads.push(lead);
    } catch (error) {
      cityError = `Saving a lead from ${market.city} failed: ${shortError(error, "database write failed")}.`;
      break;
    }
  }

  const result = {
    city: market.city,
    country: market.country,
    found: candidates.length,
    examined,
    saved: savedLeads.length,
  };
  await createActivityEvent({
    userId,
    kind: cityError ? "error" : "success",
    message: cityError ?? `Lead Hunter saved ${savedLeads.length} no-website prospects in ${market.city}, ${market.country}.`,
    metadata: JSON.stringify({ maximum: cap, ...result, source: "OpenStreetMap / Overpass" }),
  }).catch(error => console.error("[Lead Hunter] Activity record failed", shortError(error, "activity write failed")));
  return {
    requestedMaximum: cap,
    totalSaved: savedLeads.length,
    remainingCapacity: Math.max(0, cap - savedLeads.length),
    source: "OpenStreetMap / Overpass",
    markets: [result],
    leads: savedLeads,
    error: cityError,
    note: "Saved immediately to the existing Lead Hunter database. Businesses without a public email remain available for manual review; no outreach was sent.",
  };
}
