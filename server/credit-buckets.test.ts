import { describe, expect, it } from "vitest";
import { calculateCreditDebit, calculateCreditRefund, nextLagosMidnight } from "./credit-buckets";

describe("credit bucket debits", () => {
  it("consumes daily credits before purchased credits", () => {
    expect(calculateCreditDebit({
      dailyBalance: 1_300, purchasedBalance: 5_000, dailyExpiresAt: "2030-01-02T23:00:00.000Z",
      amount: 1_500, now: new Date("2030-01-02T12:00:00.000Z"),
    })).toMatchObject({ dailyBalance: 0, purchasedBalance: 4_800, balance: 4_800, dailyUsed: 1_300, purchasedUsed: 200 });
  });
  it("does not allow expired daily credits to be spent", () => {
    expect(() => calculateCreditDebit({
      dailyBalance: 1_300, purchasedBalance: 0, dailyExpiresAt: "2030-01-02T23:00:00.000Z",
      amount: 1, now: new Date("2030-01-03T00:00:00.000Z"),
    })).toThrow("Insufficient credits");
  });
  it("fails closed when a daily balance has no expiry timestamp", () => {
    expect(() => calculateCreditDebit({
      dailyBalance: 100, purchasedBalance: 0, dailyExpiresAt: null, amount: 1,
      now: new Date("2030-01-02T12:00:00.000Z"),
    })).toThrow("Insufficient credits");
  });
  it("refunds unused credits to their original buckets while the daily bucket is valid", () => {
    expect(calculateCreditRefund({
      reservedDailyCredits: 600, reservedPurchasedCredits: 400, actualCredits: 300,
      dailyExpiresAt: "2030-01-02T23:00:00.000Z", now: new Date("2030-01-02T12:00:00.000Z"),
    })).toEqual({ dailyRefund: 300, purchasedRefund: 400 });
  });
  it("moves an unused daily reservation to purchased credits after its expiry", () => {
    expect(calculateCreditRefund({
      reservedDailyCredits: 600, reservedPurchasedCredits: 400, actualCredits: 300,
      dailyExpiresAt: "2030-01-02T23:00:00.000Z", now: new Date("2030-01-03T00:00:00.000Z"),
    })).toEqual({ dailyRefund: 0, purchasedRefund: 700 });
  });
  it("uses the next midnight in Africa/Lagos as the daily expiry", () => {
    expect(nextLagosMidnight(new Date("2030-01-02T12:00:00.000Z")).toISOString())
      .toBe("2030-01-02T23:00:00.000Z");
  });
});
