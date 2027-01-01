export type VideoPricingSkus = Record<string, unknown>;

const readPositivePrice = (value: unknown): number | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const price = Number(value);
  return Number.isFinite(price) && price > 0 ? price : null;
};

const findSku = (skus: VideoPricingSkus, predicate: (key: string) => boolean) =>
  Object.entries(skus).find(([key]) => predicate(key.toLowerCase()));

const videoDimensions = (resolution: string) => {
  switch (resolution.toLowerCase()) {
    case "480p": return { width: 854, height: 480 };
    case "720p": return { width: 1280, height: 720 };
    case "1080p": return { width: 1920, height: 1080 };
    case "4k": return { width: 3840, height: 2160 };
    default: return null;
  }
};

/**
 * Returns a safe USD estimate from OpenRouter's published video pricing SKUs.
 * video_tokens is priced in USD per single output token (not per million).
 */
export function estimateVideoCostFromPricingSkus(
  pricingSkus: unknown,
  duration: number,
  resolution: string,
  generateAudio: boolean,
): number | null {
  if (!pricingSkus || typeof pricingSkus !== "object" || Array.isArray(pricingSkus)) return null;
  if (!Number.isFinite(duration) || duration <= 0) return null;

  const skus = pricingSkus as VideoPricingSkus;
  const audioPart = generateAudio ? "with_audio" : "without_audio";
  const durationKey = `duration_seconds_${audioPart}_${resolution}`;
  const durationEntry = findSku(skus, key => key === durationKey.toLowerCase());
  let estimate: number | null = null;

  if (durationEntry) {
    const perSecond = readPositivePrice(durationEntry[1]);
    if (perSecond === null) return null;
    estimate = perSecond * duration;
  } else {
    const centsEntry = findSku(skus, key =>
      key.includes("cents_per_second_output") &&
      (!key.includes("with_audio") || generateAudio) &&
      (!key.includes("without_audio") || !generateAudio) &&
      (!/(?:480p|720p|1080p|4k)/.test(key) || key.includes(resolution.toLowerCase())),
    );

    if (centsEntry) {
      const centsPerSecond = readPositivePrice(centsEntry[1]);
      if (centsPerSecond === null) return null;
      estimate = (centsPerSecond / 100) * duration;
    } else {
      const tokenEntries = Object.entries(skus).filter(([key]) => {
        const normalized = key.toLowerCase();
        return normalized.includes("video_tokens") &&
          !normalized.includes("with_video_input") &&
          !normalized.includes("video_input");
      });
      const audioSpecific = tokenEntries.filter(([key]) => key.toLowerCase().includes("with_audio"));
      const resolutionSpecific = (entries: typeof tokenEntries) =>
        entries.find(([key]) => key.toLowerCase() === `video_tokens_${resolution.toLowerCase()}_${audioPart}`) ??
        entries.find(([key]) => key.toLowerCase() === `video_tokens_${audioPart}_${resolution.toLowerCase()}`) ??
        entries.find(([key]) => key.toLowerCase() === `video_tokens_${resolution.toLowerCase()}`);

      let tokenEntry: [string, unknown] | undefined;
      if (generateAudio) {
        // An explicit audio SKU always wins. If it exists but is unreadable,
        // fail closed instead of silently substituting another rate.
        if (audioSpecific.length) {
          tokenEntry = audioSpecific.find(([key]) => {
            const normalized = key.toLowerCase();
            return normalized === `video_tokens_${resolution.toLowerCase()}_with_audio` ||
              normalized === `video_tokens_with_audio_${resolution.toLowerCase()}`;
          }) ?? audioSpecific.find(([key]) => key.toLowerCase() === "video_tokens_with_audio");
          if (!tokenEntry) return null;
        } else {
          tokenEntry = findSku(skus, key => key === `video_tokens_${resolution.toLowerCase()}`) ??
            findSku(skus, key => key === "video_tokens");
        }
      } else {
        tokenEntry = resolutionSpecific(tokenEntries.filter(([key]) => key.toLowerCase().includes("without_audio"))) ??
          findSku(skus, key => key === "video_tokens_without_audio") ??
          findSku(skus, key => key === `video_tokens_${resolution.toLowerCase()}`) ??
          findSku(skus, key => key === "video_tokens");
      }

      const tokenPriceUsd = tokenEntry ? readPositivePrice(tokenEntry[1]) : null;
      const dimensions = videoDimensions(resolution);
      if (tokenPriceUsd === null || !dimensions) return null;
      const outputTokens = (dimensions.width * dimensions.height * duration * 24) / 1024;
      estimate = outputTokens * tokenPriceUsd;
    }
  }

  if (estimate === null || !Number.isFinite(estimate) || estimate <= 0) return null;
  const minimumCentsEntry = findSku(skus, key => key === "minimum_cents_per_generation");
  const minimumUsdEntry = findSku(skus, key => key === "minimum_usd_per_generation");
  const minimumCents = minimumCentsEntry ? readPositivePrice(minimumCentsEntry[1]) : null;
  const minimumDollars = minimumUsdEntry ? readPositivePrice(minimumUsdEntry[1]) : null;
  if ((minimumCentsEntry && minimumCents === null) || (minimumUsdEntry && minimumDollars === null)) return null;
  const minimumUsd = minimumCentsEntry ? minimumCents! / 100 : minimumUsdEntry ? minimumDollars! : 0;
  const finalEstimate = Math.max(estimate, minimumUsd);
  if (!Number.isFinite(finalEstimate) || finalEstimate <= 0 || finalEstimate > 100) return null;
  return Math.ceil(finalEstimate * 1_000_000) / 1_000_000;
}
