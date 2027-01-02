/**
 * VELTO AI subscription and usage-pricing catalogue.
 *
 * This is the single approved plan schedule. It is intentionally separate from
 * the legacy Paystack product map until checkout providers support all currencies.
 * Daily credits are shared across every metered feature (chat, agents, Lead Hunter,
 * video, images, research, transcription, documents and integrations).
 */
export const VELTO_CREDIT_VALUE_NGN = 0.1;
export const VELTO_CREDITS_PER_NGN_PROVIDER_COST = 10;
export const VELTO_TOP_UP = { credits: 10_000, priceNgn: 3_000 } as const;
export const VELTO_TARGET_GROSS_MARGIN = 0.5;
/** Conservative margin model assumes the maximum currently known 5.5% provider fee. */
export const VELTO_CONSERVATIVE_PROVIDER_FEE_RATE = 0.055;

export const VELTO_PLANS = {
  starter: { name: "Starter", currency: "NGN", monthlyPrice: 0, dailyCredits: 100 },
  pro: { name: "Pro", currency: "NGN", monthlyPrice: 15_000, dailyCredits: 2_300 },
  ultra: { name: "Ultra", currency: "USD", monthlyPrice: 39.99, dailyCredits: 8_700 },
  max: { name: "Max", currency: "USD", monthlyPrice: 99.99, dailyCredits: 21_900 },
} as const;

export type VeltoPlanKey = keyof typeof VELTO_PLANS;

/**
 * Provider fees are cost pass-throughs, not an extra platform markup.
 * Unknown providers must be explicitly configured before customer billing.
 */
export const VELTO_PROVIDER_FEES = {
  openrouter: 0.055,
  "openrouter-video": 0.055,
  apify: 0,
  shotstack: 0,
  elevenlabs: 0,
  "openai-pdf-ocr": 0,
  "openai-transcription": 0,
} as const;

export type VeltoProviderKey = keyof typeof VELTO_PROVIDER_FEES;

export function getVeltoProviderFeeRate(provider: string): number {
  if (!(provider in VELTO_PROVIDER_FEES)) {
    throw new Error(`Provider fee is not configured for "${provider}". Customer billing is blocked.`);
  }
  return VELTO_PROVIDER_FEES[provider as VeltoProviderKey];
}

export function quoteVeltoUsageCredits(input: {
  provider: string;
  providerCostNgn: number;
}) {
  if (!Number.isFinite(input.providerCostNgn) || input.providerCostNgn < 0) {
    throw new Error("Provider cost must be a finite non-negative NGN amount.");
  }
  const feeRate = getVeltoProviderFeeRate(input.provider);
  const costIncludingProviderFeeNgn = input.providerCostNgn * (1 + feeRate);
  const credits = Math.ceil(costIncludingProviderFeeNgn * VELTO_CREDITS_PER_NGN_PROVIDER_COST);
  if (!Number.isSafeInteger(credits)) throw new Error("Usage credit quote exceeds the safe integer range.");
  return {
    credits,
    providerCostNgn: input.providerCostNgn,
    providerFeeRate: feeRate,
    providerFeeNgn: Number((input.providerCostNgn * feeRate).toFixed(6)),
    totalCostNgn: Number(costIncludingProviderFeeNgn.toFixed(6)),
  };
}

export function getVeltoPlanMonthlyRevenueNgn(plan: VeltoPlanKey, usdNgnRate: number): number {
  if (!Number.isFinite(usdNgnRate) || usdNgnRate < 500 || usdNgnRate > 5_000) {
    throw new Error("A current, valid USD/NGN billing rate is required.");
  }
  const product = VELTO_PLANS[plan];
  return product.currency === "USD" ? product.monthlyPrice * usdNgnRate : product.monthlyPrice;
}

export function calculateVeltoPlanEconomics(plan: VeltoPlanKey, usdNgnRate: number, days = 30) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 31) throw new Error("Billing days must be a whole number from 1 to 31.");
  const product = VELTO_PLANS[plan];
  const revenueNgn = getVeltoPlanMonthlyRevenueNgn(plan, usdNgnRate);
  const includedCredits = product.dailyCredits * days;
  const maximumProviderCostNgn = includedCredits * VELTO_CREDIT_VALUE_NGN * (1 + VELTO_CONSERVATIVE_PROVIDER_FEE_RATE);
  const grossContributionNgn = revenueNgn - maximumProviderCostNgn;
  return {
    plan,
    revenueNgn,
    dailyCredits: product.dailyCredits,
    includedCredits,
    maximumProviderCostNgn,
    grossContributionNgn,
    grossMargin: revenueNgn > 0 ? grossContributionNgn / revenueNgn : null,
  };
}
