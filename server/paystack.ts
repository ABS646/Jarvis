import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { expireDailyCreditBuckets, getDb } from "./db";
import { nextLagosMidnight } from "./credit-buckets";

export const PAYSTACK_PRODUCTS = {
  basic_monthly: { amountKobo: 1_000_000, currency: "NGN", plan: "basic", dailyCredits: 1_300, planEnv: "PAYSTACK_BASIC_PLAN_CODE" },
  pro_monthly: { amountKobo: 2_000_000, currency: "NGN", plan: "pro", dailyCredits: 2_600, planEnv: "PAYSTACK_PRO_PLAN_CODE" },
  usd_monthly: { amountKobo: 2_900, currency: "USD", plan: "usd", dailyCredits: 3_900, planEnv: "PAYSTACK_USD_PLAN_CODE" },
  credit_topup: { amountKobo: 300_000, currency: "NGN", credits: 10_000 },
} as const;
export type PaystackProduct = keyof typeof PAYSTACK_PRODUCTS;

export function validatePaystackPlan(input: {
  expectedCode: string;
  expectedAmountKobo: number;
  expectedCurrency?: "NGN" | "USD";
  plan: { plan_code?: string; amount?: number; currency?: string; interval?: string };
}) {
  if (input.plan.plan_code !== input.expectedCode ||
      Number(input.plan.amount) !== input.expectedAmountKobo ||
      input.plan.currency !== (input.expectedCurrency ?? "NGN") ||
      input.plan.interval !== "monthly") {
    throw new Error("The configured Paystack plan must match the expected amount, currency, and monthly interval. Checkout was not initialized.");
  }
  return true;
}

function secretKey() {
  const value = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!value) throw new Error("PAYSTACK_SECRET_KEY is not configured.");
  return value;
}

function safeHexEqual(expected: string, supplied: string) {
  if (!/^[a-f0-9]{128}$/i.test(expected) || !/^[a-f0-9]{128}$/i.test(supplied)) return false;
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(supplied, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyPaystackWebhookSignature(input: {
  rawBody: Buffer;
  signature?: string | null;
  legacySignature?: string | null;
  secretKey: string;
  webhookSecret?: string | null;
  nowSeconds?: number;
}) {
  const signature = input.signature?.trim();
  if (signature && input.webhookSecret) {
    const parts = signature.split(",");
    const timestamp = parts.find(part => part.startsWith("t="))?.slice(2);
    const versions = parts.filter(part => part.startsWith("v1=")).map(part => part.slice(3));
    const seconds = Number(timestamp);
    const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(seconds) || Math.abs(now - seconds) > 300 || versions.length === 0) return false;
    const expected = createHmac("sha512", input.webhookSecret).update(String(seconds) + ".").update(input.rawBody).digest("hex");
    return versions.some(value => {
      const signatureValue = value.includes(":") ? value.slice(value.indexOf(":") + 1) : value;
      return safeHexEqual(expected, signatureValue);
    });
  }
  const legacy = input.legacySignature?.trim();
  if (!legacy) return false;
  const expected = createHmac("sha512", input.secretKey).update(input.rawBody).digest("hex");
  return safeHexEqual(expected, legacy);
}

async function paystackRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch("https://api.paystack.co" + path, {
    ...init,
    headers: {
      authorization: "Bearer " + secretKey(),
      "content-type": "application/json",
      accept: "application/json",
      ...init.headers,
    },
    redirect: "error",
    signal: init.signal ?? AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({})) as { status?: boolean; message?: string; data?: T };
  if (!response.ok || body.status !== true || body.data === undefined) {
    throw new Error(body.message || "Paystack request failed with HTTP " + response.status + ".");
  }
  return body.data;
}

export async function initializePaystackCheckout(input: {
  userId: number;
  email: string;
  product: PaystackProduct;
}) {
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0) throw new Error("A valid signed-in account is required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new Error("A valid account email is required.");
  const product = PAYSTACK_PRODUCTS[input.product];
  const planCode = "planEnv" in product ? process.env[product.planEnv]?.trim() : undefined;
  if ("planEnv" in product && !planCode) throw new Error(product.planEnv + " is not configured. Create the matching monthly plan in Paystack and add its plan code.");
  if (planCode && "planEnv" in product) {
    const remotePlan = await paystackRequest<{ plan_code?: string; amount?: number; currency?: string; interval?: string }>(
      "/plan/" + encodeURIComponent(planCode),
      { method: "GET" },
    );
    validatePaystackPlan({ expectedCode: planCode, expectedAmountKobo: product.amountKobo, expectedCurrency: product.currency, plan: remotePlan });
  }
  const reference = "jv" + randomUUID().replace(/-/g, "");
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable. No payment was initialized.");
  await db.execute(sql`INSERT INTO billing_payments (reference, user_id, product_key, amount_kobo, currency, status)
    VALUES (${reference}, ${input.userId}, ${input.product}, ${product.amountKobo}, ${product.currency}, 'pending')`);

  try {
    const appUrl = (process.env.PUBLIC_APP_URL || "https://jarvis-abs-bbb7.vercel.app").replace(/\/$/, "");
    const data = await paystackRequest<{ authorization_url: string; reference: string }>("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify({
        email: input.email,
        amount: String(product.amountKobo),
        currency: product.currency,
        reference,
        callback_url: appUrl + "/dashboard?billing=complete",
        ...(planCode ? { plan: planCode } : {}),
        metadata: { jarvis_user_id: input.userId, jarvis_product_key: input.product, jarvis_reference: reference },
      }),
    });
    const authorizationUrl = new URL(data.authorization_url);
    if (authorizationUrl.protocol !== "https:" || authorizationUrl.hostname !== "checkout.paystack.com") {
      throw new Error("Paystack returned an unexpected checkout URL.");
    }
    await db.execute(sql`UPDATE billing_payments SET authorization_url = ${authorizationUrl.toString()}, updated_at = now() WHERE reference = ${reference}`);
    return { reference, authorizationUrl: authorizationUrl.toString(), amountKobo: product.amountKobo, currency: product.currency };
  } catch (error) {
    await db.execute(sql`UPDATE billing_payments SET status = 'failed', updated_at = now() WHERE reference = ${reference}`);
    throw error;
  }
}

type VerifiedTransaction = {
  status: string;
  reference: string;
  amount: number;
  currency: string;
  paid_at?: string;
  customer?: { customer_code?: string };
  plan_object?: { plan_code?: string };
  metadata?: Record<string, unknown> | string;
};

async function verifyTransaction(reference: string) {
  return paystackRequest<VerifiedTransaction>("/transaction/verify/" + encodeURIComponent(reference), { method: "GET" });
}

export function paystackWebhookEventKey(eventType: string, data: Record<string, unknown>) {
  const resource = data.id ?? data.reference ?? data.refund_reference ?? data.invoice_code ?? data.subscription_code ??
    data.transaction_reference ?? [data.status ?? "unknown", data.amount ?? "0"].join(":");
  return [eventType, String(resource)].join(":");
}

export function calculatePaystackRefundCredits(refundAmount: number, originalAmount: number, originalCredits: number) {
  if (!Number.isFinite(refundAmount) || !Number.isFinite(originalAmount) || !Number.isSafeInteger(originalCredits) ||
      refundAmount <= 0 || originalAmount <= 0 || refundAmount > originalAmount || originalCredits <= 0) {
    throw new Error("Refund amount is invalid.");
  }
  return Math.ceil(originalCredits * refundAmount / originalAmount);
}

export function paystackDailyCredits(planKey: string): number {
  const daily: Record<string, number> = { basic: 1_300, pro: 2_600, usd: 3_900 };
  return daily[planKey] ?? 0;
}

function lagosDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

async function creditOnce(userId: number, credits: number, description: string, key: string) {
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  try {
    return await db.transaction(async tx => {
      const prior = await tx.execute(sql`SELECT id FROM credit_transactions WHERE "idempotencyKey" = ${key} LIMIT 1`);
      const priorRows = (prior as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
      if (priorRows[0]) return { granted: false };
      await tx.execute(sql`INSERT INTO credit_wallets ("userId", balance) VALUES (${userId}, 0) ON CONFLICT ("userId") DO NOTHING`);
      const updated = await tx.execute(sql`UPDATE credit_wallets SET balance = balance + ${credits},
        purchased_balance = purchased_balance + ${credits}, "updatedAt" = now()
        WHERE "userId" = ${userId} RETURNING balance`);
      const rows = (updated as unknown as { rows?: Array<{ balance: number }> }).rows ?? [];
      if (!rows[0]) throw new Error("Customer wallet could not be updated.");
      await tx.execute(sql`INSERT INTO credit_transactions ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
        VALUES (${userId}, ${credits}, ${rows[0].balance}, 'grant', ${description}, ${key})`);
      return { granted: true, balance: Number(rows[0].balance) };
    });
  } catch (error) {
    const check = await db.execute(sql`SELECT id FROM credit_transactions WHERE "idempotencyKey" = ${key} LIMIT 1`);
    const rows = (check as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
    if (rows[0]) return { granted: false };
    throw error;
  }
}

async function recordSubscriptionHistory(input: {
  userId: number; subscriptionCode?: string | null; planKey: string; eventType: string;
  status: string; amount?: number | null; currency?: string | null; eventKey: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  await db.execute(sql`INSERT INTO billing_subscription_history
    (user_id, subscription_code, plan_key, event_type, status, amount_subunits, currency, event_key)
    VALUES (${input.userId}, ${input.subscriptionCode ?? null}, ${input.planKey}, ${input.eventType},
      ${input.status}, ${input.amount ?? null}, ${input.currency ?? null}, ${input.eventKey})
    ON CONFLICT (event_key) DO NOTHING`);
}

async function processSuccessfulCharge(reference: string) {
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  const orders = await db.execute(sql`SELECT reference, user_id, product_key, amount_kobo, status
    FROM billing_payments WHERE reference = ${reference} LIMIT 1`);
  const rows = (orders as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [];
  const order = rows[0];
  if (!order) return { handled: false, reason: "No matching checkout order; recurring invoices are handled separately." };
  const productKey = String(order.product_key) as PaystackProduct;
  if (!(productKey in PAYSTACK_PRODUCTS)) throw new Error("The checkout product is not recognized.");
  const verified = await verifyTransaction(reference);
  let verifiedMetadata: Record<string, unknown> = {};
  try {
    verifiedMetadata = typeof verified.metadata === "string"
      ? JSON.parse(verified.metadata) as Record<string, unknown>
      : (verified.metadata ?? {});
  } catch {
    verifiedMetadata = {};
  }
  if (verified.status !== "success" || verified.reference !== reference ||
      verified.amount !== Number(order.amount_kobo) || verified.currency !== PAYSTACK_PRODUCTS[productKey].currency ||
      Number(verifiedMetadata.jarvis_user_id) !== Number(order.user_id) ||
      verifiedMetadata.jarvis_product_key !== order.product_key ||
      verifiedMetadata.jarvis_reference !== reference) {
    await db.execute(sql`UPDATE billing_payments SET status = 'review_required', updated_at = now() WHERE reference = ${reference}`);
    throw new Error("Paystack verification did not match the expected user, product, reference, amount, and currency.");
  }
  const paid = await db.execute(sql`UPDATE billing_payments SET status = 'paid', paid_at = ${verified.paid_at ? new Date(verified.paid_at) : new Date()}, updated_at = now()
    WHERE reference = ${reference} AND status = 'pending' RETURNING user_id`);
  const paidRows = (paid as unknown as { rows?: Array<{ user_id: number }> }).rows ?? [];
  if (!paidRows[0] && order.status !== "paid") return { handled: true, duplicate: true };
  const userId = Number(paidRows[0]?.user_id ?? order.user_id);
  if (productKey === "credit_topup") {
    await creditOnce(userId, PAYSTACK_PRODUCTS.credit_topup.credits, "Paystack credit top-up", "paystack:" + reference);
  } else {
    const subscriptionProduct = PAYSTACK_PRODUCTS[productKey];
    const planCode = process.env[subscriptionProduct.planEnv]?.trim();
    if (!planCode) throw new Error("The paid subscription's configured Paystack plan code is missing; payment requires owner reconciliation.");
    const customerCode = verified.customer?.customer_code ?? null;
    await db.execute(sql`INSERT INTO billing_subscriptions
      (user_id, plan_key, plan_code, customer_code, status, last_daily_grant_date)
      VALUES (${userId}, ${subscriptionProduct.plan}, ${planCode}, ${customerCode}, 'active', NULL)
      ON CONFLICT (user_id) DO UPDATE SET plan_key = EXCLUDED.plan_key, plan_code = EXCLUDED.plan_code,
        customer_code = COALESCE(EXCLUDED.customer_code, billing_subscriptions.customer_code),
        status = 'active', last_daily_grant_date = COALESCE(billing_subscriptions.last_daily_grant_date, EXCLUDED.last_daily_grant_date),
        updated_at = now()`);
  }
  return { handled: true, product: productKey };
}

export async function handlePaystackWebhook(input: {
  rawBody: Buffer;
  signature?: string | null;
  legacySignature?: string | null;
}) {
  const key = secretKey();
  if (!verifyPaystackWebhookSignature({
    rawBody: input.rawBody,
    signature: input.signature,
    legacySignature: input.legacySignature,
    secretKey: key,
    webhookSecret: process.env.PAYSTACK_WEBHOOK_SECRET,
  })) throw new Error("Invalid Paystack webhook signature.");
  let event: { event?: string; data?: Record<string, unknown> };
  try { event = JSON.parse(input.rawBody.toString("utf8")) as typeof event; }
  catch { throw new Error("Invalid Paystack webhook JSON."); }
  const eventType = String(event.event ?? "");
  const data = event.data ?? {};
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  const eventKey = paystackWebhookEventKey(eventType, data);
  const seen = await db.execute(sql`SELECT event_key FROM billing_webhook_events WHERE event_key = ${eventKey} LIMIT 1`);
  if (((seen as unknown as { rows?: unknown[] }).rows ?? []).length) return { duplicate: true };

  if (eventType === "charge.success" && typeof data.reference === "string") {
    const result = await processSuccessfulCharge(data.reference);
    if (!result.handled) {
      const subscription = data.subscription as { subscription_code?: string } | undefined;
      const code = typeof data.subscription_code === "string" ? data.subscription_code : subscription?.subscription_code;
      if (code) {
        const found = await db.execute(sql`SELECT user_id, plan_key FROM billing_subscriptions WHERE subscription_code = ${code} LIMIT 1`);
        const sub = (found.rows ?? [])[0] as { user_id?: number; plan_key?: string } | undefined;
        await db.execute(sql`UPDATE billing_subscriptions SET status = 'active', updated_at = now() WHERE subscription_code = ${code}`);
        if (sub?.user_id && sub.plan_key) {
          const productKey = sub.plan_key === "basic" ? "basic_monthly" : sub.plan_key === "pro" ? "pro_monthly" : "usd_monthly";
          await db.execute(sql`INSERT INTO billing_payments
            (reference, user_id, product_key, amount_kobo, currency, status, paid_at)
            VALUES (${data.reference}, ${sub.user_id}, ${productKey}, ${Number(data.amount ?? 0)}, ${String(data.currency ?? "NGN")}, 'paid', ${data.paid_at ? new Date(String(data.paid_at)) : new Date()})
            ON CONFLICT (reference) DO NOTHING`);
          await recordSubscriptionHistory({ userId: sub.user_id, subscriptionCode: code, planKey: sub.plan_key,
            eventType: "charge.success", status: "active", amount: Number(data.amount ?? 0),
            currency: String(data.currency ?? "NGN"), eventKey });
        }
      }
    }
  } else if (eventType === "charge.failed" && typeof data.reference === "string") {
    await db.execute(sql`UPDATE billing_payments SET status = 'failed', updated_at = now() WHERE reference = ${data.reference} AND status = 'pending'`);
  } else if (eventType === "subscription.create") {
    const customer = data.customer as { customer_code?: string; email?: string } | undefined;
    const plan = data.plan as { plan_code?: string } | undefined;
    if (customer?.customer_code && customer.email && plan?.plan_code && typeof data.subscription_code === "string") {
      const basicCode = process.env.PAYSTACK_BASIC_PLAN_CODE?.trim();
      const proCode = process.env.PAYSTACK_PRO_PLAN_CODE?.trim();
      const usdCode = process.env.PAYSTACK_USD_PLAN_CODE?.trim();
      const planKey = plan.plan_code === basicCode ? "basic" : plan.plan_code === proCode ? "pro" : plan.plan_code === usdCode ? "usd" : null;
      const matchedUser = await db.execute(sql`SELECT id FROM users WHERE lower(email) = lower(${customer.email}) LIMIT 1`);
      const matchedRows = (matchedUser as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
      if (planKey && matchedRows[0]) {
        await db.execute(sql`INSERT INTO billing_subscriptions
          (user_id, plan_key, plan_code, customer_code, subscription_code, status, last_daily_grant_date)
          VALUES (${matchedRows[0].id}, ${planKey}, ${plan.plan_code}, ${customer.customer_code}, ${data.subscription_code}, 'active', NULL)
          ON CONFLICT (user_id) DO UPDATE SET plan_key = EXCLUDED.plan_key, plan_code = EXCLUDED.plan_code,
            customer_code = EXCLUDED.customer_code, subscription_code = EXCLUDED.subscription_code,
            status = 'active', updated_at = now()`);
        await recordSubscriptionHistory({ userId: Number(matchedRows[0].id), subscriptionCode: data.subscription_code,
          planKey, eventType, status: "active", eventKey });
      }
    }
  } else if (["subscription.not_renew", "subscription.disable", "invoice.payment_failed", "invoice.payment_succeeded", "invoice.update"].includes(eventType)) {
    const subscription = data.subscription as { subscription_code?: string } | undefined;
    const code = typeof data.subscription_code === "string" ? data.subscription_code : subscription?.subscription_code;
    if (code) {
      const found = await db.execute(sql`SELECT user_id, plan_key FROM billing_subscriptions WHERE subscription_code = ${code} LIMIT 1`);
      const sub = (found.rows ?? [])[0] as { user_id?: number; plan_key?: string } | undefined;
      const status = eventType === "subscription.not_renew" ? "non_renewing"
        : eventType === "subscription.disable" ? "disabled"
          : eventType === "invoice.payment_failed" ? "past_due"
            : (eventType === "invoice.payment_succeeded" || data.paid === true || data.paid === 1 || data.status === "success") ? "active" : "past_due";
      await db.execute(sql`UPDATE billing_subscriptions SET status = ${status}, updated_at = now() WHERE subscription_code = ${code}`);
      if (sub?.user_id && sub.plan_key) {
        const transaction = data.transaction as { reference?: string; amount?: number; currency?: string; paid_at?: string } | undefined;
        if (status === "active" && typeof transaction?.reference === "string" && transaction.reference) {
          const productKey = sub.plan_key === "basic" ? "basic_monthly" : sub.plan_key === "pro" ? "pro_monthly" : "usd_monthly";
          await db.execute(sql`INSERT INTO billing_payments
            (reference, user_id, product_key, amount_kobo, currency, status, paid_at)
            VALUES (${transaction.reference}, ${sub.user_id}, ${productKey}, ${Number(transaction.amount ?? data.amount ?? 0)},
              ${String(transaction.currency ?? data.currency ?? "NGN")}, 'paid',
              ${transaction.paid_at ? new Date(transaction.paid_at) : data.paid_at ? new Date(String(data.paid_at)) : new Date()})
            ON CONFLICT (reference) DO NOTHING`);
        }
        await recordSubscriptionHistory({
          userId: Number(sub.user_id), subscriptionCode: code, planKey: sub.plan_key, eventType, status,
          amount: Number.isFinite(Number(data.amount)) ? Number(data.amount) : null,
          currency: typeof data.currency === "string" ? data.currency : null, eventKey,
        });
      }
    }
  } else if (["refund.pending", "refund.processing", "refund.failed", "refund.processed"].includes(eventType)) {
    const transactionReference = String(data.transaction_reference ?? "");
    if (transactionReference) {
      const found = await db.execute(sql`SELECT reference, user_id, product_key, amount_kobo, currency
        FROM billing_payments WHERE reference = ${transactionReference} LIMIT 1`);
      const order = (found.rows ?? [])[0] as { reference: string; user_id: number; product_key: string; amount_kobo: number; currency: string } | undefined;
      if (order) {
        if (eventType === "refund.pending" || eventType === "refund.processing") {
          await db.execute(sql`UPDATE billing_payments SET status = 'refund_pending', updated_at = now() WHERE reference = ${transactionReference}`);
        } else if (eventType === "refund.failed") {
          await db.execute(sql`UPDATE billing_payments SET status = 'paid', updated_at = now() WHERE reference = ${transactionReference} AND status = 'refund_pending'`);
        } else {
          const refundAmount = Number(data.amount);
          const originalAmount = Number(order.amount_kobo);
          const currencyMatches = String(data.currency ?? order.currency) === order.currency;
          if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > originalAmount || !currencyMatches) {
            await db.execute(sql`UPDATE billing_payments SET status = 'review_required', updated_at = now() WHERE reference = ${transactionReference}`);
          } else if (order.product_key === "credit_topup") {
            const refundCredits = calculatePaystackRefundCredits(refundAmount, originalAmount, PAYSTACK_PRODUCTS.credit_topup.credits);
            const refundKey = ("paystack-refund:" + String(data.refund_reference ?? eventKey)).slice(0, 191);
            const result = await db.transaction(async tx => {
              const prior = await tx.execute(sql`SELECT amount FROM credit_transactions WHERE "idempotencyKey" = ${refundKey} LIMIT 1`);
              const priorRow = (prior.rows ?? [])[0] as { amount?: number } | undefined;
              if (priorRow) return { complete: Math.abs(Number(priorRow.amount ?? 0)) >= refundCredits };
              const locked = await tx.execute(sql`SELECT daily_balance, purchased_balance FROM credit_wallets WHERE "userId" = ${order.user_id} FOR UPDATE`);
              const wallet = (locked.rows ?? [])[0] as { daily_balance: number; purchased_balance: number } | undefined;
              if (!wallet) return { complete: false };
              const debit = Math.min(Number(wallet.purchased_balance), refundCredits);
              const purchasedBalance = Number(wallet.purchased_balance) - debit;
              const dailyBalance = Number(wallet.daily_balance);
              const balance = purchasedBalance + dailyBalance;
              await tx.execute(sql`UPDATE credit_wallets SET balance = ${balance}, purchased_balance = ${purchasedBalance}, "updatedAt" = now()
                WHERE "userId" = ${order.user_id}`);
              if (debit > 0) {
                await tx.execute(sql`INSERT INTO credit_transactions ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
                  VALUES (${order.user_id}, ${-debit}, ${balance}, 'refund', 'Reversed refunded Paystack top-up credits', ${refundKey})
                  ON CONFLICT ("idempotencyKey") DO NOTHING`);
              }
              return { complete: debit === refundCredits };
            });
            await db.execute(sql`UPDATE billing_payments SET status = ${result.complete ? "refunded" : "review_required"}, updated_at = now()
              WHERE reference = ${transactionReference}`);
          } else {
            await db.execute(sql`UPDATE billing_payments SET status = 'refunded', updated_at = now() WHERE reference = ${transactionReference}`);
            const subResult = await db.execute(sql`SELECT plan_key, subscription_code FROM billing_subscriptions WHERE user_id = ${order.user_id} LIMIT 1`);
            const sub = (subResult.rows ?? [])[0] as { plan_key?: string; subscription_code?: string | null } | undefined;
            await db.execute(sql`UPDATE billing_subscriptions SET status = 'disabled', updated_at = now() WHERE user_id = ${order.user_id}`);
            const dailyRefundKey = ("paystack-refund-daily:" + String(data.refund_reference ?? eventKey)).slice(0, 191);
            await db.transaction(async tx => {
              const prior = await tx.execute(sql`SELECT id FROM credit_transactions WHERE "idempotencyKey" = ${dailyRefundKey} LIMIT 1`);
              if ((prior.rows ?? []).length) return;
              const locked = await tx.execute(sql`SELECT daily_balance, purchased_balance FROM credit_wallets WHERE "userId" = ${order.user_id} FOR UPDATE`);
              const wallet = (locked.rows ?? [])[0] as { daily_balance: number; purchased_balance: number } | undefined;
              if (!wallet) return;
              const dailyBalance = Number(wallet.daily_balance);
              const purchasedBalance = Number(wallet.purchased_balance);
              const balance = purchasedBalance;
              await tx.execute(sql`UPDATE credit_wallets SET balance = ${balance}, daily_balance = 0,
                daily_expires_at = now(), "updatedAt" = now() WHERE "userId" = ${order.user_id}`);
              if (dailyBalance > 0) await tx.execute(sql`INSERT INTO credit_transactions
                ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
                VALUES (${order.user_id}, ${-dailyBalance}, ${balance}, 'refund', 'Reversed remaining daily subscription credits after refund', ${dailyRefundKey})
                ON CONFLICT ("idempotencyKey") DO NOTHING`);
            });
            if (sub?.plan_key) await recordSubscriptionHistory({ userId: Number(order.user_id), subscriptionCode: sub.subscription_code,
              planKey: sub.plan_key, eventType, status: "disabled", amount: refundAmount, currency: String(data.currency ?? order.currency), eventKey });
          }
        }
      }
    }
  }
  await db.execute(sql`INSERT INTO billing_webhook_events (event_key, event_type) VALUES (${eventKey}, ${eventType}) ON CONFLICT (event_key) DO NOTHING`);
  return { duplicate: false, event: eventType };
}

export async function grantDueSubscriptionCredits() {
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  const today = lagosDate();
  await expireDailyCreditBuckets();
  const dailyExpiresAt = nextLagosMidnight(new Date());
  const result = await db.execute(sql`SELECT s.user_id, s.plan_key FROM billing_subscriptions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.status IN ('active','non_renewing') AND u.role = 'user'
      AND (s.last_daily_grant_date IS NULL OR s.last_daily_grant_date < ${today}::date)`);
  const rows = (result as unknown as { rows?: Array<{ user_id: number; plan_key: "basic" | "pro" | "usd" }> }).rows ?? [];
  let granted = 0;
  for (const row of rows) {
    const credits = paystackDailyCredits(row.plan_key);
    const key = "subscription-daily:" + row.user_id + ":" + today;
    await db.transaction(async tx => {
      const claim = await tx.execute(sql`INSERT INTO billing_daily_grants (user_id, grant_date, credits)
        VALUES (${row.user_id}, ${today}::date, ${credits}) ON CONFLICT (user_id, grant_date) DO NOTHING RETURNING id`);
      const claimRows = (claim as unknown as { rows?: Array<{ id: number }> }).rows ?? [];
      if (!claimRows[0]) return;
      await tx.execute(sql`INSERT INTO credit_wallets ("userId", balance, daily_balance, purchased_balance)
        VALUES (${row.user_id}, 0, 0, 0) ON CONFLICT ("userId") DO NOTHING`);
      const locked = await tx.execute(sql`SELECT purchased_balance FROM credit_wallets WHERE "userId" = ${row.user_id} FOR UPDATE`);
      const wallet = (locked as unknown as { rows?: Array<{ purchased_balance: number }> }).rows?.[0];
      if (!wallet) throw new Error("Subscription wallet could not be locked.");
      const newBalance = Number(wallet.purchased_balance) + credits;
      await tx.execute(sql`UPDATE credit_wallets SET balance = ${newBalance}, daily_balance = ${credits},
        daily_expires_at = ${dailyExpiresAt}, "updatedAt" = now() WHERE "userId" = ${row.user_id}`);
      await tx.execute(sql`INSERT INTO credit_transactions ("userId", amount, "balanceAfter", kind, description, "idempotencyKey")
        VALUES (${row.user_id}, ${credits}, ${newBalance}, 'grant', 'Daily subscription allowance', ${key})`);
      await tx.execute(sql`UPDATE billing_subscriptions SET last_daily_grant_date = ${today}::date, updated_at = now() WHERE user_id = ${row.user_id}`);
      granted += 1;
    });
  }
  return { checked: rows.length, granted, date: today };
}

export async function createSubscriptionManagementLink(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  const result = await db.execute(sql`SELECT subscription_code, status FROM billing_subscriptions
    WHERE user_id = ${userId} LIMIT 1`);
  const row = ((result as unknown as { rows?: Array<{ subscription_code: string | null; status: string }> }).rows ?? [])[0];
  if (!row?.subscription_code || !["active", "past_due", "non_renewing"].includes(row.status)) {
    throw new Error("There is no manageable Paystack subscription on this account.");
  }
  const data = await paystackRequest<{ link: string }>(
    "/subscription/" + encodeURIComponent(row.subscription_code) + "/manage/link",
    { method: "GET" },
  );
  const link = new URL(data.link);
  if (link.protocol !== "https:" || !["paystack.com", "www.paystack.com"].includes(link.hostname)) {
    throw new Error("Paystack returned an unexpected subscription-management URL.");
  }
  return { url: link.toString() };
}

export async function getBillingHistory(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Billing database is unavailable.");
  const payments = await db.execute(sql`SELECT reference, product_key, amount_kobo, currency, status, paid_at, created_at
    FROM billing_payments WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 50`);
  const subscriptions = await db.execute(sql`SELECT plan_key, status, subscription_code, created_at, updated_at
    FROM billing_subscriptions WHERE user_id = ${userId} LIMIT 1`);
  const subscriptionHistory = await db.execute(sql`SELECT event_type, status, plan_key, amount_subunits, currency, created_at
    FROM billing_subscription_history WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 50`);
  return {
    payments: (payments as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [],
    subscription: ((subscriptions as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [])[0] ?? null,
    subscriptionHistory: (subscriptionHistory as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? [],
  };
}
