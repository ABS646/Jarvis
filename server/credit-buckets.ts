export type CreditBucketInput = {
  dailyBalance: number;
  purchasedBalance: number;
  dailyExpiresAt: Date | string | null;
  amount: number;
  now?: Date;
};

export function calculateCreditDebit(input: CreditBucketInput) {
  if (![input.dailyBalance, input.purchasedBalance, input.amount].every(Number.isSafeInteger) ||
      input.dailyBalance < 0 || input.purchasedBalance < 0 || input.amount <= 0) {
    throw new Error("Credit balances and debit amounts must be non-negative whole numbers.");
  }
  const now = input.now ?? new Date();
  const expiresAt = input.dailyExpiresAt ? new Date(input.dailyExpiresAt) : null;
  const dailyExpired = input.dailyBalance > 0 && (!expiresAt || expiresAt.getTime() <= now.getTime());
  const availableDaily = dailyExpired ? 0 : input.dailyBalance;
  const dailyUsed = Math.min(availableDaily, input.amount);
  const purchasedUsed = input.amount - dailyUsed;
  if (purchasedUsed > input.purchasedBalance) throw new Error("Insufficient credits. Add credits before starting this task.");
  const dailyBalance = availableDaily - dailyUsed;
  const purchasedBalance = input.purchasedBalance - purchasedUsed;
  return {
    dailyBalance,
    purchasedBalance,
    balance: dailyBalance + purchasedBalance,
    dailyUsed,
    purchasedUsed,
    expiredDailyCredits: dailyExpired ? input.dailyBalance : 0,
  };
}

export function nextLagosMidnight(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day) + 1, -1));
}
