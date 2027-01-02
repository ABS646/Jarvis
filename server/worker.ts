import { decryptSecret, fetchProviderIdentity, type Provider } from "./connectors";
import { claimNextBackgroundJob, finishBackgroundJob, getDb, getEnvironmentSecret, getServiceConnectionById, markBackgroundJobWaiting, recoverStaleBackgroundJobs, retryBackgroundJob, updateServiceConnectionIdentity, updateAgentRun, updateWorkflowTask, queueBackgroundJob, createApprovalRequest } from "./db";
import { callbackUrl, signN8nPayload } from "./n8n";
import { processAgentRun } from "./agent-runner";
import { listPlatformUsers } from "./db";
import { ENV } from "./_core/env";
import { processOwnerGmailInbox } from "./gmail-auto-replies";
import { discoverRestaurantLeads, type RestaurantLeadMarket } from "./lead-hunter/chat-discovery";
import { isCampaignStopped } from "./lead-hunter/campaigns";
import { sql } from "drizzle-orm";

// One city per invocation keeps the work below Vercel's function deadline.
export const MARKETS_PER_BATCH = 1;

export const MAX_BACKGROUND_JOB_ATTEMPTS = 4;

export function clampLeadCampaignCapacity(totalSaved: number, remaining: number) {
  const saved = Math.min(100, Math.max(0, Math.floor(Number.isFinite(totalSaved) ? totalSaved : 0)));
  const available = Math.max(0, Math.floor(Number.isFinite(remaining) ? remaining : 0));
  return { totalSaved: saved, remaining: Math.min(available, 100 - saved) };
}

export function backgroundRetryDelayMs(attempt: number) {
  const safeAttempt = Math.max(1, Math.min(Math.floor(attempt), MAX_BACKGROUND_JOB_ATTEMPTS));
  return Math.min(15 * 60_000, 30_000 * 2 ** (safeAttempt - 1));
}

async function dispatchN8nWebhook(job: Awaited<ReturnType<typeof claimNextBackgroundJob>>) {
  if (!job) throw new Error("Background job is missing");
  throw new Error("n8n execution is paused until downstream workflow costs can be bounded and charged to the shared wallet. No webhook was sent.");
  const webhookRecord = await getEnvironmentSecret("N8N_WEBHOOK_URL", job.userId);
  if (!webhookRecord) throw new Error("N8N_WEBHOOK_URL is not configured in the API Vault");
  const webhookUrl = decryptSecret(webhookRecord.encryptedValue);
  const payload = JSON.parse(job.payload) as { workflowPayload: Record<string, unknown> };
  const body = JSON.stringify({
    idempotencyKey: job.idempotencyKey,
    callbackUrl: callbackUrl(),
    payload: payload.workflowPayload,
  });
  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-JARVIS-Signature": signN8nPayload(body) },
    body,
  });
  if (!response.ok) throw new Error(`n8n webhook returned HTTP ${response.status}`);
  await markBackgroundJobWaiting(job.id);
}

export async function processNextBackgroundJob(only?: { userId?: number; kind?: string; excludeKind?: string }) {
  await recoverStaleBackgroundJobs();
  const job = await claimNextBackgroundJob(only);
  if (!job) return { status: "idle" as const };

  try {
    const payload = JSON.parse(job.payload) as { connectionId?: number; provider?: Provider };
    if (job.kind === "sync_connection" && payload.connectionId && payload.provider) {
      const connection = await getServiceConnectionById(payload.connectionId, job.userId);
      if (!connection?.encryptedAccessToken) throw new Error("Connection token is missing");
      const identity = await fetchProviderIdentity(payload.provider, decryptSecret(connection.encryptedAccessToken));
      await updateServiceConnectionIdentity(connection.id, job.userId, identity);
    } else if (job.kind === "agent_run") {
      const payload = JSON.parse(job.payload) as { runId?: number };
      if (!Number.isSafeInteger(payload.runId) || !payload.runId || payload.runId < 1) throw new Error("Agent run job payload is invalid.");
      const result = await processAgentRun(payload.runId, job.userId);
      await finishBackgroundJob(job.id, "succeeded", undefined, JSON.stringify(result));
      return { status: "succeeded" as const, jobId: job.id, kind: job.kind, result };
    } else if (job.kind === "lead_hunter_campaign") {
      const campaign = JSON.parse(job.payload) as { taskId: number; markets: RestaurantLeadMarket[]; marketIndex: number; remaining: number; totalSaved: number; requestId: string; lastError?: string | null; failedMarkets?: Array<{ city: string; country: string; error: string }>; leads?: Array<{ id: number; name: string; city: string; country: string; phone: string | null; email: string | null; score: number; sourceUrl: string }> };
      if (!Number.isSafeInteger(campaign.taskId) || !Array.isArray(campaign.markets) || campaign.marketIndex < 0 || campaign.marketIndex >= campaign.markets.length || campaign.remaining < 0) throw new Error("Lead Hunter campaign payload is invalid.");
      // Jobs queued by pre-100-cap deployments can survive a release. Clamp them
      // before any discovery call so legacy payloads cannot continue past 100.
      Object.assign(campaign, clampLeadCampaignCapacity(campaign.totalSaved, campaign.remaining));
      if (await isCampaignStopped(job.userId, campaign.taskId)) {
        await finishBackgroundJob(job.id, "succeeded", undefined, JSON.stringify({ stopped: true }));
        return { status: "succeeded" as const, jobId: job.id, kind: job.kind };
      }
      if (campaign.remaining <= 0) {
        await updateWorkflowTask(campaign.taskId, job.userId, {
          status: "completed",
          progress: 100,
          detail: JSON.stringify({
            requestedMaximum: campaign.totalSaved,
            totalSaved: campaign.totalSaved,
            remainingCapacity: 0,
            completedMarkets: campaign.markets.length,
            totalMarkets: campaign.markets.length,
            leads: (campaign.leads ?? []).slice(0, 100),
            status: "complete",
          }),
          error: null,
        });
        await finishBackgroundJob(job.id, "succeeded", undefined, JSON.stringify({
          totalSaved: campaign.totalSaved,
          completedMarkets: campaign.markets.length,
        }));
        return { status: "succeeded" as const, jobId: job.id, kind: job.kind };
      }
      const size = MARKETS_PER_BATCH;
      const batchMarkets = campaign.markets.slice(campaign.marketIndex, campaign.marketIndex + size);
      const market = batchMarkets[0];
      // Publish the active market before the network lookup so chat never leaves
      // a queued campaign looking frozen while the worker is searching.
      await updateWorkflowTask(campaign.taskId, job.userId, {
        status: "running",
        progress: Math.min(99, Math.round((campaign.marketIndex / campaign.markets.length) * 100)),
        detail: JSON.stringify({
          requestedMaximum: campaign.remaining + campaign.totalSaved,
          totalSaved: campaign.totalSaved,
          remainingCapacity: campaign.remaining,
          completedMarkets: campaign.marketIndex,
          totalMarkets: campaign.markets.length,
          activeMarket: market,
          lastUpdatedAt: new Date().toISOString(),
          leads: campaign.leads ?? [],
          status: "searching",
        }),
      });
      const quota = Math.min(75, Math.floor(campaign.remaining / batchMarkets.length));
      const settled = await Promise.allSettled(batchMarkets.map(item => discoverRestaurantLeads(job.userId, [item], quota)));
      const succeeded = settled.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      // A failed city is recorded and skipped. The campaign must continue to the next city.
      const cityFailure = settled.find(result => result.status === "rejected");
      const partialFailure = succeeded.find(result => typeof result.error === "string" && result.error.length > 0);
      const cityError = cityFailure?.status === "rejected"
        ? (cityFailure.reason instanceof Error ? cityFailure.reason.message : "City discovery failed.").slice(0, 1000)
        : partialFailure?.error?.slice(0, 1000) ?? null;
      const batch = {
        totalSaved: Math.min(campaign.remaining, succeeded.reduce((sum, result) => sum + result.totalSaved, 0)),
        leads: succeeded.flatMap(result => result.leads).slice(0, campaign.remaining),
        markets: succeeded.flatMap(result => result.markets),
      };
      const totalSaved = campaign.totalSaved + batch.totalSaved;
      const remaining = Math.max(0, campaign.remaining - batch.totalSaved);
      const leads = [...(campaign.leads ?? []), ...(batch.leads ?? [])].slice(0, 100);
      const failedMarkets = cityError ? [...(campaign.failedMarkets ?? []), { city: market.city, country: market.country, error: cityError }].slice(-20) : (campaign.failedMarkets ?? []);
      const db = await getDb();
      if (!db) throw new Error("Database is not available while recording Lead Hunter city results.");
      await db.execute(sql`
        UPDATE lead_discovery_jobs SET
          discovered_today = LEAST(daily_target, discovered_today + ${batch.totalSaved}),
          status = CASE WHEN status = 'paused' THEN 'paused' ELSE ${cityError ? "error" : "idle"} END,
          last_error = ${cityError},
          last_run_at = now(),
          updated_at = now()
        WHERE user_id = ${job.userId}
          AND country = ${market.country}
          AND city = ${market.city}
          AND category = ${market.category ?? "all"}
      `);
      // Stage 1 only discovers and saves prospects. Contact drafts are created
      // later in the owner-reviewed batch workflow, never as a side effect of search.
      const nextIndex = campaign.marketIndex + batchMarkets.length;
      if (await isCampaignStopped(job.userId, campaign.taskId)) {
        await finishBackgroundJob(job.id, "succeeded", undefined, JSON.stringify({ stopped: true }));
        return { status: "succeeded" as const, jobId: job.id, kind: job.kind };
      }
      const complete = remaining <= 0 || nextIndex >= campaign.markets.length;
      const progress = complete ? 100 : Math.min(99, Math.round((nextIndex / campaign.markets.length) * 100));
      await updateWorkflowTask(campaign.taskId, job.userId, {
        status: complete ? "completed" : "running",
        progress,
        detail: JSON.stringify({ requestedMaximum: campaign.remaining + campaign.totalSaved, totalSaved, remainingCapacity: remaining, completedMarkets: nextIndex, totalMarkets: campaign.markets.length, activeMarket: null, lastMarket: market, latestBatch: batch.markets[0] ?? null, lastError: cityError ?? campaign.lastError ?? null, failedMarkets, lastUpdatedAt: new Date().toISOString(), leads, status: complete ? "completed" : "running" }),
        error: cityError ?? null,
      });
      if (complete) {
        await finishBackgroundJob(job.id, "succeeded", undefined, JSON.stringify({ totalSaved, completedMarkets: nextIndex }));
        return { status: "succeeded" as const, jobId: job.id, kind: job.kind, result: { totalSaved, completedMarkets: nextIndex } };
      }
      // Queue the next city before completing this job. If the queue insert fails,
      // the current running job remains retryable and the city is safely deduplicated.
      await queueBackgroundJob({
        userId: job.userId,
        kind: "lead_hunter_campaign",
        status: "queued",
        payload: JSON.stringify({ ...campaign, marketIndex: nextIndex, remaining, totalSaved, lastError: cityError ?? campaign.lastError ?? null, failedMarkets, leads }),
        idempotencyKey: `lead-hunter:${campaign.requestId}:${nextIndex}`,
        runAfter: new Date(),
        attempts: 0,
      });
      await finishBackgroundJob(job.id, "succeeded", undefined, JSON.stringify({ marketCompleted: market, totalSaved }));
      return { status: "batch_succeeded" as const, jobId: job.id, kind: job.kind, result: { totalSaved, completedMarkets: nextIndex, totalMarkets: campaign.markets.length } };
    } else if (job.kind === "n8n_webhook") {
      await dispatchN8nWebhook(job);
      return { status: "waiting_callback" as const, jobId: job.id, kind: job.kind };
    } else if (job.kind !== "health_check") {
      throw new Error(`Unsupported background job: ${job.kind}`);
    }
    await finishBackgroundJob(job.id, "succeeded");
    return { status: "succeeded" as const, jobId: job.id, kind: job.kind };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Background job failed";
    // Only replay idempotent internal work. Never automatically replay an external
    // webhook after an ambiguous response because the remote side may have acted.
    const retryable = job.kind === "sync_connection" || job.kind === "health_check" || job.kind === "agent_run" || job.kind === "lead_hunter_campaign";
    if (retryable && job.attempts < MAX_BACKGROUND_JOB_ATTEMPTS) {
      const delayMs = backgroundRetryDelayMs(job.attempts);
      const retryAt = new Date(Date.now() + delayMs);
      await retryBackgroundJob(job.id, retryAt, message);
      return { status: "retry_scheduled" as const, jobId: job.id, kind: job.kind, attempts: job.attempts, retryAt: retryAt.toISOString() };
    }
    if (job.kind === "lead_hunter_campaign") {
      const campaign = JSON.parse(job.payload) as { taskId?: number };
      if (Number.isSafeInteger(campaign.taskId) && campaign.taskId) await updateWorkflowTask(campaign.taskId, job.userId, { status: "failed", error: message.slice(0, 4000) });
    }
    if (job.kind === "agent_run") {
      const payload = JSON.parse(job.payload) as { runId?: number };
      if (Number.isSafeInteger(payload.runId) && payload.runId && payload.runId > 0) {
        await updateAgentRun(payload.runId, job.userId, { status: "failed", error: message.slice(0, 4000) });
      }
    }
    await finishBackgroundJob(job.id, "failed", message);
    return { status: "failed" as const, jobId: job.id, error: message, manualReconciliationRequired: job.kind === "n8n_webhook" };
  }
}


/** Scheduled inbox monitor. Only the configured platform owner's Gmail is eligible. */
export async function processOwnerGmailAutoReplies() {
  const ownerEmail = ENV.adminEmail.trim().toLowerCase();
  if (!ownerEmail) return { status: "disabled" as const, reason: "Owner email is not configured." };
  const admins = await listPlatformUsers(200);
  const owner = admins.find(user => user.role === "admin" && user.email?.trim().toLowerCase() === ownerEmail);
  if (!owner) return { status: "disabled" as const, reason: "Owner admin account is unavailable." };
  try {
    const result = await processOwnerGmailInbox(owner.id, 5);
    return { status: "checked" as const, ...result };
  } catch (error) {
    console.error("[Gmail auto-reply] Scheduled inbox processing failed", error instanceof Error ? error.message : "unknown error");
    return { status: "failed" as const, error: error instanceof Error ? error.message : "Gmail auto-reply failed." };
  }
}
