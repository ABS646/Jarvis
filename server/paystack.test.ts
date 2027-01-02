import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PAYSTACK_PRODUCTS, calculatePaystackRefundCredits, paystackDailyCredits, paystackWebhookEventKey, validatePaystackPlan, verifyPaystackWebhookSignature } from "./paystack";

describe("Paystack billing catalog", () => {
  it("uses the approved NGN and USD prices and credit grants", () => {
    expect(PAYSTACK_PRODUCTS.basic_monthly).toMatchObject({ amountKobo: 1_000_000, dailyCredits: 1_300 });
    expect(PAYSTACK_PRODUCTS.pro_monthly).toMatchObject({ amountKobo: 2_000_000, dailyCredits: 2_600 });
    expect(PAYSTACK_PRODUCTS.usd_monthly).toMatchObject({ amountKobo: 2_900, currency: "USD", dailyCredits: 3_900 });
    expect(PAYSTACK_PRODUCTS.credit_topup).toMatchObject({ amountKobo: 300_000, currency: "NGN", credits: 10_000 });
  });
  it("grants the correct daily credits for every subscription plan", () => {
    expect(paystackDailyCredits("basic")).toBe(1_300);
    expect(paystackDailyCredits("pro")).toBe(2_600);
    expect(paystackDailyCredits("usd")).toBe(3_900);
    expect(paystackDailyCredits("unknown")).toBe(0);
  });
});

describe("Paystack plan verification", () => {
  it("accepts only the configured NGN monthly plan at the server-owned price", () => {
    expect(validatePaystackPlan({
      expectedCode: "PLN_basic",
      expectedAmountKobo: 1_000_000,
      plan: { plan_code: "PLN_basic", amount: 1_000_000, currency: "NGN", interval: "monthly" },
    })).toBe(true);
  });
  it("accepts the USD monthly plan in cents", () => {
    expect(validatePaystackPlan({ expectedCode: "PLN_usd", expectedAmountKobo: 2_900, expectedCurrency: "USD", plan: { plan_code: "PLN_usd", amount: 2_900, currency: "USD", interval: "monthly" } })).toBe(true);
  });
  it("rejects a mismatched amount, currency, interval, or plan code", () => {
    expect(() => validatePaystackPlan({
      expectedCode: "PLN_basic",
      expectedAmountKobo: 1_000_000,
      plan: { plan_code: "PLN_basic", amount: 999_000, currency: "NGN", interval: "monthly" },
    })).toThrow();
  });
});

describe("Paystack webhook signature verification", () => {
  const rawBody = Buffer.from(JSON.stringify({ event: "charge.success", data: { reference: "abc" } }));
  it("accepts the legacy HMAC-SHA512 signature", () => {
    const secretKey = "test_secret";
    const signature = createHmac("sha512", secretKey).update(rawBody).digest("hex");
    expect(verifyPaystackWebhookSignature({ rawBody, secretKey, legacySignature: signature })).toBe(true);
  });
  it("rejects an invalid legacy signature", () => {
    expect(verifyPaystackWebhookSignature({ rawBody, secretKey: "test_secret", legacySignature: "0".repeat(128) })).toBe(false);
  });
  it("accepts a timestamped signing-secret signature", () => {
    const nowSeconds = 1_800_000_000;
    const webhookSecret = "whsec_test";
    const digest = createHmac("sha512", webhookSecret).update(String(nowSeconds) + ".").update(rawBody).digest("hex");
    expect(verifyPaystackWebhookSignature({
      rawBody, secretKey: "unused", webhookSecret, nowSeconds,
      signature: `t=${nowSeconds},v1=whk_test:${digest}`,
    })).toBe(true);
  });
  it("rejects stale signed events", () => {
    const nowSeconds = 1_800_000_000;
    const webhookSecret = "whsec_test";
    const digest = createHmac("sha512", webhookSecret).update(String(nowSeconds - 301) + ".").update(rawBody).digest("hex");
    expect(verifyPaystackWebhookSignature({
      rawBody, secretKey: "unused", webhookSecret, nowSeconds,
      signature: `t=${nowSeconds - 301},v1=whk_test:${digest}`,
    })).toBe(false);
  });
});

describe("Paystack webhook idempotency and refunds", () => {
  it("derives stable keys for duplicate webhook deliveries and distinguishes refund states", () => {
    const payload = { transaction_reference: "tx-1", refund_reference: "rf-1", amount: "150000", status: "processed" };
    expect(paystackWebhookEventKey("refund.processed", payload)).toBe("refund.processed:rf-1");
    expect(paystackWebhookEventKey("refund.processed", payload)).toBe(paystackWebhookEventKey("refund.processed", payload));
    expect(paystackWebhookEventKey("refund.pending", payload)).not.toBe(paystackWebhookEventKey("refund.processed", payload));
  });
  it("reverses only the proportional purchased credits for partial and full refunds", () => {
    expect(calculatePaystackRefundCredits(150_000, 300_000, 10_000)).toBe(5_000);
    expect(calculatePaystackRefundCredits(300_000, 300_000, 10_000)).toBe(10_000);
    expect(() => calculatePaystackRefundCredits(350_000, 300_000, 10_000)).toThrow(/invalid/);
  });
});
