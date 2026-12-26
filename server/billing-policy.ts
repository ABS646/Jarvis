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

const DEFAULT_USD_NGN = 1500;
const AI_COST_SHARE = 0.30;
const COST_CONTINGENCY = 0.20;
export const VIDEO_PROVIDER_RESERVATION_BUFFER = 1.25;

/** Reserve 25% above the live catalogue estimate because OpenRouter's Video API does not support provider.max_price. */
export function reserveVideoProviderCost(estimatedUsd: number) {
  if (!Number.isFinite(estimatedUsd) || estimatedUsd <= 0 || estimatedUsd > 80) {
    throw new Error("Video provider estimate is outside the supported reservation range.");
  }
  return Math.ceil(estimatedUsd * VIDEO_PROVIDER_RESERVATION_BUFFER * 1_000_000) / 1_000_000;
}

function getUsdNgnRate() {
  const configured = Number(process.env.BILLING_USD_NGN_RATE);
  return Number.isFinite(configured) && configured >= 500 && configured <= 5000
    ? configured
    : DEFAULT_USD_NGN;
}

/**
 * One J.A.R.V.I.S credit is one NGN of customer value in the Nigerian wallet.
 * The 20% buffer is applied to provider cost before targeting a 30% AI cost share.
 */
export function quoteVideoCredits(input: { model: VideoModelKey; durationSeconds: number }) {
  const model = VIDEO_MODEL_RATES[input.model];
  const fxRate = getUsdNgnRate();
  const providerCostUsd = model.usdPerSecond * input.durationSeconds;
  const providerCostNgn = providerCostUsd * fxRate;
  const bufferedCostNgn = providerCostNgn * (1 + COST_CONTINGENCY);
  const estimatedCredits = Math.ceil(bufferedCostNgn / AI_COST_SHARE);

  return {
    model: input.model,
    modelLabel: model.label,
    durationSeconds: input.durationSeconds,
    currency: "NGN" as const,
    fxRateNgnPerUsd: fxRate,
    providerCostUsd: Number(providerCostUsd.toFixed(4)),
    providerCostNgn: Math.ceil(providerCostNgn),
    contingencyNgn: Math.ceil(bufferedCostNgn - providerCostNgn),
    estimatedCredits,
    assumptions: {
      aiCostSharePercent: AI_COST_SHARE * 100,
      contingencyPercent: COST_CONTINGENCY * 100,
      providerRateUsdPerSecond: model.usdPerSecond,
    },
    requiresConfirmation: true as const,
    liveGenerationEnabled: false as const,
  };
}


/** Convert a provider's live USD maximum/actual cost into customer credits.
 * One credit represents one NGN. A 20% safety buffer and 30% variable-cost
 * target are applied. Paid billing fails closed if the owner has not configured FX.
 */
export function quoteProviderCostCredits(providerCostUsd: number) {
  if (!Number.isFinite(providerCostUsd) || providerCostUsd < 0 || providerCostUsd > 100) {
    throw new Error("Provider cost is outside the supported billing range.");
  }
  if (providerCostUsd === 0) {
    return { estimatedCredits: 0, fxRateNgnPerUsd: null, providerCostUsd };
  }
  const configured = Number(process.env.BILLING_USD_NGN_RATE);
  if (!Number.isFinite(configured) || configured < 500 || configured > 5000) {
    throw new Error("BILLING_USD_NGN_RATE must be configured with a current NGN-per-USD rate before paid video generation.");
  }
  const fxRateNgnPerUsd = configured;
  const estimatedCredits = Math.ceil(providerCostUsd * fxRateNgnPerUsd * 1.2 / 0.3);
  if (!Number.isSafeInteger(estimatedCredits) || estimatedCredits <= 0) {
    throw new Error("The customer video price could not be calculated safely.");
  }
  return { estimatedCredits, fxRateNgnPerUsd, providerCostUsd };
}
