export type LeadScoreInput = {
  hasWebsite: boolean;
  weakWebsite?: boolean;
  hasActiveSocial?: boolean;
  hasReachableContact: boolean;
  industryFit: boolean;
  hasAiChat?: boolean;
};

export type LeadScoreResult = {
  score: number;
  qualified: boolean;
  reasons: string[];
};

/** Transparent 0–100 lead score matching the Lead Hunter specification. */
export function scoreLead(input: LeadScoreInput): LeadScoreResult {
  const reasons: string[] = [];
  let score = 0;
  if (!input.hasWebsite) { score += 40; reasons.push("No website found"); }
  else if (input.weakWebsite) { score += 25; reasons.push("Website appears weak or incomplete"); }
  if (input.hasActiveSocial) { score += 15; reasons.push("Public social presence found"); }
  if (input.hasReachableContact) { score += 10; reasons.push("Public contact channel available"); }
  if (input.industryFit) { score += 10; reasons.push("Industry fits website or customer-support services"); }
  if (input.hasAiChat) { score -= 30; reasons.push("Existing AI chat detected"); }
  score = Math.max(0, Math.min(100, score));
  return { score, qualified: input.hasReachableContact && score >= 40, reasons };
}
