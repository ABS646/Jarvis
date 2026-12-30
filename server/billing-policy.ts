/**
 * Server-owned pricing policy. These values are planning defaults, not payment
 * authorization. Refresh provider rates and FX before enabling real charges.
 */
export const VIDEO_MODEL_RATES = {
  "kling3-standard-audio": { label: "Kling 3.0 Standard · audio", usdPerSecond: 0.13 },
  "veo31-fast-audio": { label: "Veo 3.1 Fast · audio", usdPerSecond: 0.15 },
  "gen4-turbo": { label: "Gen-4 Turbo · silent", usdPerSecond: 0.05 },
  "kling4-720p": { label: "Kling 4.0 · 720p", usdPerSecond: 0.157 },
} as const;

export type VideoModelKey = keyof typeof VIDEO_MODEL_RATES;

const CREDITS_PER_NGN_PROVIDER_COST = 10;
export const VIDEO_PROVIDER_RESERVATION_BUFFER = 1.25;

/** Reserve 25% above the live catalogue estimate because OpenRouter's Video API does not support provider.max_price. */
export function reserveVideoProviderCost(estimatedUsd: number) {
  if (!Number.isFinite(estimatedUsd) || estimatedUsd <= 0 || estimatedUsd > 80) {
    throw new Error("Video provider estimate is outside the supported reservation range.");
  }
  return Math.ceil(estimatedUsd * VIDEO_PROVIDER_RESERVATION_BUFFER * 1_000_000) / 1_000_000;
}

export function getUsdNgnRate() {
  const configured = Number(process.env.BILLING_USD_NGN_RATE);
  if (!Number.isFinite(configured) || configured < 500 || configured > 5000) {
    throw new Error("BILLING_USD_NGN_RATE must be configured with a current NGN-per-USD rate before customer billing.");
  }
  return configured;
}

/**
 * The approved conversion is 10 credits per NGN of provider cost.
 * No second margin multiplier is applied to an already converted provider cost.
 */
export function quoteVideoCredits(input: { model: VideoModelKey; durationSeconds: number }) {
  const model = VIDEO_MODEL_RATES[input.model];
  const fxRate = getUsdNgnRate();
  const providerCostUsd = model.usdPerSecond * input.durationSeconds;
  const providerCostNgn = providerCostUsd * fxRate;
  const estimatedCredits = Math.ceil(providerCostNgn * CREDITS_PER_NGN_PROVIDER_COST);

  return {
    model: input.model,
    modelLabel: model.label,
    durationSeconds: input.durationSeconds,
    currency: "NGN" as const,
    fxRateNgnPerUsd: fxRate,
    providerCostUsd: Number(providerCostUsd.toFixed(6)),
    providerCostNgn: Number(providerCostNgn.toFixed(4)),
    contingencyNgn: 0,
    estimatedCredits,
    assumptions: {
      creditsPerNgnProviderCost: CREDITS_PER_NGN_PROVIDER_COST,
      providerRateUsdPerSecond: model.usdPerSecond,
    },
    requiresConfirmation: true as const,
    liveGenerationEnabled: false as const,
  };
}


/** Convert actual or conservatively reserved USD provider cost using the approved fixed credit conversion. */
export function quoteProviderCostCredits(providerCostUsd: number, fxRateOverride?: number) {
  if (!Number.isFinite(providerCostUsd) || providerCostUsd < 0 || providerCostUsd > 100) {
    throw new Error("Provider cost is outside the supported billing range.");
  }
  if (providerCostUsd === 0) {
    return { estimatedCredits: 0, fxRateNgnPerUsd: fxRateOverride ?? null, providerCostUsd };
  }
  const fxRateNgnPerUsd = fxRateOverride ?? getUsdNgnRate();
  if (!Number.isFinite(fxRateNgnPerUsd) || fxRateNgnPerUsd < 500 || fxRateNgnPerUsd > 5000) {
    throw new Error("The stored USD/NGN billing rate is invalid.");
  }
  const estimatedCredits = Math.ceil(providerCostUsd * fxRateNgnPerUsd * CREDITS_PER_NGN_PROVIDER_COST);
  if (!Number.isSafeInteger(estimatedCredits) || estimatedCredits < 0) {
    throw new Error("The customer credit amount could not be calculated safely.");
  }
  return { estimatedCredits, fxRateNgnPerUsd, providerCostUsd };
}

export function calculateCreditSettlement(reservedCredits: number, actualProviderCostUsd: number, fxRateNgnPerUsd: number) {
  if (!Number.isSafeInteger(reservedCredits) || reservedCredits < 0) throw new Error("Reserved credits must be a non-negative whole number.");
  const actualCredits = quoteProviderCostCredits(actualProviderCostUsd, fxRateNgnPerUsd).estimatedCredits;
  return {
    actualCredits,
    refundCredits: Math.max(0, reservedCredits - actualCredits),
    additionalCredits: Math.max(0, actualCredits - reservedCredits),
  };
}
