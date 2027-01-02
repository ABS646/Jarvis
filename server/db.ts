import { and, asc, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  activityEvents,
  approvalRequests,
  backgroundJobs,
  creditTransactions,
  chatSessions,
  creditWallets,
  environmentSecrets,
  InsertActivityEvent,
  InsertApprovalRequest,
  InsertBackgroundJob,
  InsertEnvironmentSecret,
  InsertServiceConnection,
  InsertUser,
  InsertWorkflowTask,
  knowledgeChunks,
  knowledgeDocuments,
  serviceConnections,
  users,
  workflowTasks,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { calculateCreditDebit } from "./credit-buckets";
import { inngest } from "./inngest-client";

let _pool: Pool | null = null;
let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create one small pool per serverless instance so Vercel can reuse warm connections.
export async function getDb() {
  if (!_db && ENV.databaseUrl) {
    try {
      _pool = new Pool({
        connectionString: ENV.databaseUrl,
        max: 1,
        ssl: { rejectUnauthorized: false },
      });
      _db = drizzle(_pool);
    } catch (error) {
      console.warn("[Database] Failed to initialize PostgreSQL:", error);
      _pool = null;
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  try {
    const values: InsertUser = { openId: user.openId };
    const updateSet: Record<string, unknown> = {};
    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];
    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };
    textFields.forEach(assignNullable);
    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }
    if (!values.lastSignedIn) values.lastSignedIn = new Date();
    if (Object.keys(updateSet).length === 0)
      updateSet.lastSignedIn = new Date();
    await db
      .insert(users)
      .values(values)
      .onConflictDoUpdate({ target: users.openId, set: updateSet });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function isConfiguredPlatformOwner(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available while checking billing privileges.");
  const configuredEmail = ENV.adminEmail.trim().toLowerCase();
  if (!configuredEmail) return false;
  const result = await db.select({ role: users.role, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = result[0];
  return Boolean(user && user.role === "admin" && user.email?.trim().toLowerCase() === configuredEmail);
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }
  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function updateUserProfile(openId: string, name: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(users).set({ name }).where(eq(users.openId, openId));
  return getUserByOpenId(openId);
}

export async function listServiceConnections(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db
    .select({
      id: serviceConnections.id,
      provider: serviceConnections.provider,
      status: serviceConnections.status,
      accountId: serviceConnections.accountId,
      accountLabel: serviceConnections.accountLabel,
      scopes: serviceConnections.scopes,
      expiresAt: serviceConnections.expiresAt,
      lastUsedAt: serviceConnections.lastUsedAt,
    })
    .from(serviceConnections)
    .where(eq(serviceConnections.userId, userId));
}
export async function upsertServiceConnection(values: InsertServiceConnection) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db
    .select()
    .from(serviceConnections)
    .where(
      and(
        eq(serviceConnections.userId, values.userId),
        eq(serviceConnections.provider, values.provider)
      )
    )
    .limit(1);
  if (existing[0]) {
    await db
      .update(serviceConnections)
      .set(values)
      .where(eq(serviceConnections.id, existing[0].id));
    return { ...existing[0], ...values };
  }
  await db.insert(serviceConnections).values(values);
  return (
    await db
      .select()
      .from(serviceConnections)
      .where(
        and(
          eq(serviceConnections.userId, values.userId),
          eq(serviceConnections.provider, values.provider)
        )
      )
      .limit(1)
  )[0];
}
export async function getServiceConnectionByProvider(provider: string, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return (await db.select().from(serviceConnections).where(and(
    eq(serviceConnections.provider, provider),
    eq(serviceConnections.userId, userId),
    eq(serviceConnections.status, "connected")
  )).limit(1))[0];
}
export async function updateServiceConnectionTokens(
  id: number,
  userId: number,
  values: { encryptedAccessToken: string; expiresAt: Date | null }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(serviceConnections).set({
    encryptedAccessToken: values.encryptedAccessToken,
    expiresAt: values.expiresAt,
    lastUsedAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(serviceConnections.id, id),
    eq(serviceConnections.userId, userId),
    eq(serviceConnections.provider, "gmail")
  ));
}
export async function getServiceConnectionById(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return (
    await db
      .select()
      .from(serviceConnections)
      .where(
        and(
          eq(serviceConnections.id, id),
          eq(serviceConnections.userId, userId)
        )
      )
      .limit(1)
  )[0];
}
export async function updateServiceConnectionIdentity(
  id: number,
  userId: number,
  identity: { accountId: string; accountLabel: string; metadata: string }
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db
    .update(serviceConnections)
    .set({
      accountId: identity.accountId,
      accountLabel: identity.accountLabel,
      metadata: identity.metadata,
      status: "connected",
      lastUsedAt: new Date(),
    })
    .where(
      and(eq(serviceConnections.id, id), eq(serviceConnections.userId, userId))
    );
}
export async function revokeServiceConnection(
  provider: string,
  userId: number
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db
    .update(serviceConnections)
    .set({
      status: "revoked",
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      expiresAt: null,
    })
    .where(
      and(
        eq(serviceConnections.provider, provider),
        eq(serviceConnections.userId, userId)
      )
    );
}
export async function queueBackgroundJob(values: InsertBackgroundJob) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  let job: typeof backgroundJobs.$inferSelect | undefined;
  try {
    await db.insert(backgroundJobs).values(values);
  } catch (error) {
    const existing = await db
      .select()
      .from(backgroundJobs)
      .where(
        and(
          eq(backgroundJobs.idempotencyKey, values.idempotencyKey),
          eq(backgroundJobs.userId, values.userId)
        )
      )
      .limit(1);
    if (!existing[0]) throw error;
    job = existing[0];
  }
  if (!job) {
    job = (
      await db
        .select()
        .from(backgroundJobs)
        .where(eq(backgroundJobs.idempotencyKey, values.idempotencyKey))
        .limit(1)
    )[0];
  }
  if (job?.status === "queued") {
    try {
      await inngest.send({
        id: `velto-background-job-${job.id}`,
        name: "velto/background-job.queued",
        data: { userId: job.userId, kind: job.kind },
      });
    } catch (error) {
      // The existing scheduled database worker remains the fallback if Inngest
      // is not configured or temporarily unavailable.
      console.warn("[Inngest] Could not dispatch background job; scheduled worker will pick it up.", error instanceof Error ? error.message : "unknown error");
    }
  }
  if (!job) throw new Error("Queued background job could not be loaded.");
  return job;
}
export async function claimNextBackgroundJob(only?: { userId?: number; kind?: string; excludeKind?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const now = new Date();
  const candidates = await db
    .select()
    .from(backgroundJobs)
    .where(
      and(
        eq(backgroundJobs.status, "queued"),
        lte(backgroundJobs.runAfter, now),
        ...(only?.userId ? [eq(backgroundJobs.userId, only.userId)] : []),
        ...(only?.kind ? [eq(backgroundJobs.kind, only.kind as typeof backgroundJobs.$inferSelect.kind)] : []),
        ...(only?.excludeKind ? [sql`${backgroundJobs.kind} <> ${only.excludeKind}`] : [])
      )
    )
    .orderBy(asc(backgroundJobs.runAfter))
    .limit(10);
  for (const candidate of candidates) {
    const update = await db
      .update(backgroundJobs)
      .set({
        status: "running",
        lockedAt: now,
        attempts: candidate.attempts + 1,
      })
      .where(
        and(
          eq(backgroundJobs.id, candidate.id),
          eq(backgroundJobs.status, "queued")
        )
      );
    if (update.rowCount && update.rowCount > 0)
      return {
        ...candidate,
        status: "running",
        lockedAt: now,
        attempts: candidate.attempts + 1,
      };
  }
  return undefined;
}
export async function retryBackgroundJob(id: number, runAfter: Date, lastError: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(backgroundJobs).set({
    status: "queued",
    runAfter,
    lockedAt: null,
    lastError: lastError.slice(0, 8000),
    updatedAt: new Date(),
  }).where(and(eq(backgroundJobs.id, id), eq(backgroundJobs.status, "running")));
}

export async function recoverStaleBackgroundJobs() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const cutoff = new Date(Date.now() - 2 * 60 * 1000);
  // Only replay idempotent internal jobs. A webhook may have completed remotely
  // even if this worker died before recording its acknowledgement.
  const recoverable = await db.update(backgroundJobs).set({
    status: "queued",
    runAfter: new Date(),
    lockedAt: null,
    lastError: "Recovered after a stale worker lock; safe internal job will be retried.",
    updatedAt: new Date(),
  }).where(and(
    eq(backgroundJobs.status, "running"),
    lt(backgroundJobs.lockedAt, cutoff),
    sql`${backgroundJobs.kind} IN ('sync_connection', 'health_check', 'agent_run', 'lead_hunter_campaign')`,
    sql`${backgroundJobs.attempts} < 4`
  )).returning({ id: backgroundJobs.id });

  // Exhausted agent runs require operator review. Keep this cleanup isolated:
  // a legacy/missing agent_runs table must never block unrelated Lead Hunter jobs.
  try {
    await db.execute(sql`
      UPDATE agent_runs SET status = 'failed',
        error = 'Agent worker lease expired after the retry limit. Review the run before restarting it.',
        completed_at = NOW(), updated_at = NOW()
      WHERE id IN (
        SELECT (payload::jsonb ->> 'runId')::integer FROM background_jobs
        WHERE status = 'running' AND locked_at < ${cutoff}
          AND kind = 'agent_run' AND attempts >= 4
          AND payload::jsonb ? 'runId'
      )
    `);
  } catch (error) {
    console.warn("[Worker] Could not mark exhausted agent runs; continuing stale-job cleanup.", error instanceof Error ? error.message : String(error));
  }
  // Surface exhausted Lead Hunter campaigns as failed instead of leaving the UI
  // indefinitely displaying SEARCHING after their background job has stopped.
  try {
    await db.execute(sql`
      UPDATE workflow_tasks SET status = 'failed',
        error = 'Lead Hunter worker lease expired after the retry limit. Start a new campaign to continue.',
        "updatedAt" = NOW()
      WHERE id IN (
        SELECT (payload::jsonb ->> 'taskId')::integer FROM background_jobs
        WHERE status = 'running' AND locked_at < ${cutoff}
          AND kind = 'lead_hunter_campaign' AND attempts >= 4
          AND payload::jsonb ? 'taskId'
      )
    `);
  } catch (error) {
    console.warn("[Worker] Could not mark exhausted Lead Hunter tasks; background job will still be failed.", error instanceof Error ? error.message : String(error));
  }
  await db.update(backgroundJobs).set({
    status: "failed",
    lockedAt: null,
    lastError: "Worker lease expired and automatic retries are exhausted or unsafe. Review the job before manually retrying it.",
    updatedAt: new Date(),
  }).where(and(
    eq(backgroundJobs.status, "running"),
    lt(backgroundJobs.lockedAt, cutoff),
    sql`(${backgroundJobs.kind} = 'n8n_webhook' OR ${backgroundJobs.attempts} >= 4)`
  ));
  return { recovered: recoverable.length };
}

export async function listLeadHunterBackgroundJobs(userId: number, limit = 10) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 30);
  const result = await db.execute(sql`
    SELECT id, status, attempts,
      "runAfter" AS "runAfter", "lockedAt" AS "lockedAt",
      "lastError" AS "lastError", "resultPayload" AS "resultPayload",
      "createdAt" AS "createdAt", "updatedAt" AS "updatedAt",
      payload::jsonb ->> 'taskId' AS "taskId",
      payload::jsonb ->> 'marketIndex' AS "marketIndex",
      payload::jsonb -> 'markets' -> 0 ->> 'city' AS city,
      payload::jsonb -> 'markets' -> 0 ->> 'country' AS country
    FROM background_jobs
    WHERE "userId" = ${userId} AND kind = 'lead_hunter_campaign'
    ORDER BY id DESC
    LIMIT ${safeLimit}
  `);
  return (result.rows ?? []) as Array<{
    id: number; status: string; attempts: number; runAfter: Date; lockedAt: Date | null;
    lastError: string | null; resultPayload: string | null; createdAt: Date; updatedAt: Date;
    taskId: string | null; marketIndex: string | null; city: string | null; country: string | null;
  }>;
}

export async function getBackgroundJobByIdempotencyKey(idempotencyKey: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return (
    await db
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.idempotencyKey, idempotencyKey))
      .limit(1)
  )[0];
}
export async function markBackgroundJobWaiting(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db
    .update(backgroundJobs)
    .set({ status: "waiting_callback", lockedAt: null })
    .where(eq(backgroundJobs.id, id));
}
export async function finishBackgroundJob(
  id: number,
  status: "succeeded" | "failed",
  lastError?: string,
  resultPayload?: string
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db
    .update(backgroundJobs)
    .set({
      status,
      lastError: lastError ?? null,
      resultPayload: resultPayload ?? null,
      lockedAt: null,
    })
    .where(eq(backgroundJobs.id, id));
}
export type AgentRunStatus = "queued" | "planning" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type AgentStepStatus = "pending" | "running" | "waiting_approval" | "completed" | "failed" | "skipped";
export type AgentRunRecord = {
  id: number; userId: number; goal: string; status: AgentRunStatus; planJson: string | null;
  resultJson: string | null; error: string | null; progress: number; currentStep: number;
  idempotencyKey: string; createdAt: Date; updatedAt: Date; startedAt: Date | null; completedAt: Date | null;
};
export type AgentRunStepRecord = {
  id: number; runId: number; userId: number; stepIndex: number; title: string; description: string;
  toolName: string; inputJson: string; outputJson: string | null; status: AgentStepStatus;
  requiresApproval: boolean; approvalRequestId: number | null; attempts: number; error: string | null;
  createdAt: Date; updatedAt: Date; startedAt: Date | null; completedAt: Date | null;
};

export async function createAgentRun(userId: number, goal: string, idempotencyKey: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`
    INSERT INTO agent_runs (user_id, goal, idempotency_key)
    VALUES (${userId}, ${goal}, ${idempotencyKey})
    ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
    RETURNING id, user_id AS "userId", goal, status, plan_json AS "planJson",
      result_json AS "resultJson", error, progress, current_step AS "currentStep",
      idempotency_key AS "idempotencyKey", created_at AS "createdAt", updated_at AS "updatedAt",
      started_at AS "startedAt", completed_at AS "completedAt"
  `);
  const row = (result.rows ?? [])[0] as AgentRunRecord | undefined;
  if (!row || row.userId !== userId) throw new Error("Agent run could not be created");
  return row;
}

export async function getAgentRun(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`
    SELECT id, user_id AS "userId", goal, status, plan_json AS "planJson",
      result_json AS "resultJson", error, progress, current_step AS "currentStep",
      idempotency_key AS "idempotencyKey", created_at AS "createdAt", updated_at AS "updatedAt",
      started_at AS "startedAt", completed_at AS "completedAt"
    FROM agent_runs WHERE id = ${id} AND user_id = ${userId} LIMIT 1
  `);
  return (result.rows ?? [])[0] as AgentRunRecord | undefined;
}

export async function listAgentRuns(userId: number, limit = 30) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`
    SELECT id, user_id AS "userId", goal, status, plan_json AS "planJson",
      result_json AS "resultJson", error, progress, current_step AS "currentStep",
      idempotency_key AS "idempotencyKey", created_at AS "createdAt", updated_at AS "updatedAt",
      started_at AS "startedAt", completed_at AS "completedAt"
    FROM agent_runs WHERE user_id = ${userId}
    ORDER BY created_at DESC LIMIT ${Math.min(Math.max(limit, 1), 100)}
  `);
  return (result.rows ?? []) as AgentRunRecord[];
}

export async function listAgentRunSteps(runId: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`
    SELECT id, run_id AS "runId", user_id AS "userId", step_index AS "stepIndex",
      title, description, tool_name AS "toolName", input_json AS "inputJson",
      output_json AS "outputJson", status, requires_approval AS "requiresApproval",
      approval_request_id AS "approvalRequestId", attempts, error,
      created_at AS "createdAt", updated_at AS "updatedAt", started_at AS "startedAt",
      completed_at AS "completedAt"
    FROM agent_run_steps WHERE run_id = ${runId} AND user_id = ${userId}
    ORDER BY step_index ASC
  `);
  return (result.rows ?? []) as AgentRunStepRecord[];
}

export async function setAgentRunPlan(id: number, userId: number, planJson: string, steps: Array<{
  title: string; description: string; toolName: string; inputJson: string; requiresApproval: boolean;
}>) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const current = await tx.execute(sql`SELECT status FROM agent_runs WHERE id = ${id} AND user_id = ${userId} FOR UPDATE`);
    if (!(current.rows ?? []).length) throw new Error("Agent run not found");
    await tx.execute(sql`DELETE FROM agent_run_steps WHERE run_id = ${id} AND user_id = ${userId}`);
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      await tx.execute(sql`
        INSERT INTO agent_run_steps (run_id, user_id, step_index, title, description, tool_name, input_json, requires_approval)
        VALUES (${id}, ${userId}, ${index}, ${step.title}, ${step.description}, ${step.toolName}, ${step.inputJson}, ${step.requiresApproval})
      `);
    }
    await tx.execute(sql`
      UPDATE agent_runs SET plan_json = ${planJson}, status = 'running', progress = 0,
        current_step = 0, error = NULL, started_at = COALESCE(started_at, NOW()), updated_at = NOW()
      WHERE id = ${id} AND user_id = ${userId}
    `);
  });
}

export async function updateAgentRunStep(id: number, userId: number, values: {
  status?: AgentStepStatus; outputJson?: string | null; error?: string | null;
  approvalRequestId?: number | null; incrementAttempts?: boolean;
  toolName?: string; inputJson?: string; title?: string; description?: string; requiresApproval?: boolean;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.execute(sql`
    UPDATE agent_run_steps SET
      status = COALESCE(${values.status ?? null}, status),
      tool_name = COALESCE(${values.toolName ?? null}, tool_name),
      input_json = COALESCE(${values.inputJson ?? null}, input_json),
      title = COALESCE(${values.title ?? null}, title),
      description = COALESCE(${values.description ?? null}, description),
      requires_approval = COALESCE(${values.requiresApproval ?? null}, requires_approval),
      output_json = CASE WHEN ${values.outputJson !== undefined} THEN ${values.outputJson ?? null} ELSE output_json END,
      error = CASE WHEN ${values.error !== undefined} THEN ${values.error ?? null} ELSE error END,
      approval_request_id = CASE WHEN ${values.approvalRequestId !== undefined} THEN ${values.approvalRequestId ?? null} ELSE approval_request_id END,
      attempts = attempts + ${values.incrementAttempts ? 1 : 0},
      started_at = CASE WHEN ${values.status === "running"} THEN COALESCE(started_at, NOW()) ELSE started_at END,
      completed_at = CASE WHEN ${values.status === "pending"} THEN NULL
        WHEN ${values.status === "completed" || values.status === "failed" || values.status === "skipped"} THEN NOW()
        ELSE completed_at END,
      updated_at = NOW()
    WHERE id = ${id} AND user_id = ${userId}
  `);
}

export async function updateAgentRun(id: number, userId: number, values: {
  status?: AgentRunStatus; progress?: number; currentStep?: number; resultJson?: string | null; error?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.execute(sql`
    UPDATE agent_runs SET
      status = COALESCE(${values.status ?? null}, status),
      progress = COALESCE(${values.progress ?? null}, progress),
      current_step = COALESCE(${values.currentStep ?? null}, current_step),
      result_json = CASE WHEN ${values.resultJson !== undefined} THEN ${values.resultJson ?? null} ELSE result_json END,
      error = CASE WHEN ${values.error !== undefined} THEN ${values.error ?? null} ELSE error END,
      completed_at = CASE WHEN ${values.status === "completed" || values.status === "failed" || values.status === "cancelled"} THEN NOW()
        WHEN ${values.status === "queued" || values.status === "planning" || values.status === "running" || values.status === "waiting_approval"} THEN NULL
        ELSE completed_at END,
      updated_at = NOW()
    WHERE id = ${id} AND user_id = ${userId}
  `);
}

export async function createWorkflowTaskFromAgentStep(values: {
  userId: number; agentRunStepId: number; title: string; detail: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`
    INSERT INTO workflow_tasks ("userId", "title", "detail", "agentRunStepId")
    VALUES (${values.userId}, ${values.title}, ${values.detail}, ${values.agentRunStepId})
    ON CONFLICT ("agentRunStepId") WHERE "agentRunStepId" IS NOT NULL
    DO UPDATE SET "agentRunStepId" = EXCLUDED."agentRunStepId"
    RETURNING id, "userId", title, detail, status, progress, "approvalRequired", error,
      "createdAt", "updatedAt", "agentRunStepId"
  `);
  return (result.rows ?? [])[0];
}

export async function listActivityEvents(userId: number, limit = 50) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db
    .select()
    .from(activityEvents)
    .where(eq(activityEvents.userId, userId))
    .orderBy(desc(activityEvents.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}
export async function createActivityEvent(values: InsertActivityEvent) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.insert(activityEvents).values(values);
  return (
    await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.userId, values.userId))
      .orderBy(desc(activityEvents.createdAt))
      .limit(1)
  )[0];
}
export async function listWorkflowTasks(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db
    .select()
    .from(workflowTasks)
    .where(eq(workflowTasks.userId, userId))
    .orderBy(desc(workflowTasks.updatedAt), desc(workflowTasks.id))
    .limit(100);
}
export async function createWorkflowTask(values: InsertWorkflowTask) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.insert(workflowTasks).values(values);
  return (
    await db
      .select()
      .from(workflowTasks)
      .where(eq(workflowTasks.userId, values.userId))
      .orderBy(desc(workflowTasks.createdAt))
      .limit(1)
  )[0];
}
export async function updateWorkflowTask(
  id: number,
  userId: number,
  values: Partial<
    Pick<
      InsertWorkflowTask,
      "title" | "detail" | "status" | "progress" | "approvalRequired" | "error"
    >
  >
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db
    .select()
    .from(workflowTasks)
    .where(and(eq(workflowTasks.id, id), eq(workflowTasks.userId, userId)))
    .limit(1);
  if (!existing[0]) throw new Error("Task not found");
  await db
    .update(workflowTasks)
    .set(values)
    .where(and(eq(workflowTasks.id, id), eq(workflowTasks.userId, userId)));
  return (
    await db
      .select()
      .from(workflowTasks)
      .where(and(eq(workflowTasks.id, id), eq(workflowTasks.userId, userId)))
      .limit(1)
  )[0];
}
export async function deleteWorkflowTask(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db
    .select({ id: workflowTasks.id })
    .from(workflowTasks)
    .where(and(eq(workflowTasks.id, id), eq(workflowTasks.userId, userId)))
    .limit(1);
  if (!existing[0]) throw new Error("Task not found");
  await db
    .delete(workflowTasks)
    .where(and(eq(workflowTasks.id, id), eq(workflowTasks.userId, userId)));
  return { success: true as const, id };
}
export async function listApprovalRequests(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db
    .select()
    .from(approvalRequests)
    .where(eq(approvalRequests.userId, userId))
    .orderBy(desc(approvalRequests.updatedAt))
    .limit(600);
}
export async function createApprovalRequest(values: InsertApprovalRequest) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  try {
    await db.insert(approvalRequests).values(values);
  } catch (error) {
    const existing = await db
      .select()
      .from(approvalRequests)
      .where(
        and(
          eq(approvalRequests.idempotencyKey, values.idempotencyKey),
          eq(approvalRequests.userId, values.userId)
        )
      )
      .limit(1);
    if (!existing[0]) throw error;
    return existing[0];
  }
  return (
    await db
      .select()
      .from(approvalRequests)
      .where(eq(approvalRequests.idempotencyKey, values.idempotencyKey))
      .limit(1)
  )[0];
}
export async function decideApprovalRequest(
  id: number,
  userId: number,
  status: "approved" | "rejected"
) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db
    .select()
    .from(approvalRequests)
    .where(
      and(eq(approvalRequests.id, id), eq(approvalRequests.userId, userId))
    )
    .limit(1);
  if (!existing[0]) throw new Error("Approval request not found");
  if (existing[0].status !== "pending") return existing[0];
  await db
    .update(approvalRequests)
    .set({ status, decidedAt: new Date(), executionStatus: "not_started" })
    .where(
      and(
        eq(approvalRequests.id, id),
        eq(approvalRequests.userId, userId),
        eq(approvalRequests.status, "pending")
      )
    );
  return (
    await db
      .select()
      .from(approvalRequests)
      .where(
        and(eq(approvalRequests.id, id), eq(approvalRequests.userId, userId))
      )
      .limit(1)
  )[0];
}
export async function listEnvironmentSecrets(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db
    .select()
    .from(environmentSecrets)
    .where(eq(environmentSecrets.userId, userId))
    .orderBy(asc(environmentSecrets.name));
}
export async function getEnvironmentSecret(name: string, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return (
    await db
      .select()
      .from(environmentSecrets)
      .where(
        and(
          eq(environmentSecrets.userId, userId),
          eq(environmentSecrets.name, name)
        )
      )
      .limit(1)
  )[0];
}
export async function deleteEnvironmentSecret(name: string, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db
    .select({ id: environmentSecrets.id })
    .from(environmentSecrets)
    .where(
      and(
        eq(environmentSecrets.userId, userId),
        eq(environmentSecrets.name, name)
      )
    )
    .limit(1);
  if (!existing[0]) return { success: true as const, deleted: false as const };
  await db
    .delete(environmentSecrets)
    .where(
      and(
        eq(environmentSecrets.id, existing[0].id),
        eq(environmentSecrets.userId, userId)
      )
    );
  return { success: true as const, deleted: true as const };
}
export async function upsertEnvironmentSecret(values: InsertEnvironmentSecret) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db
    .select()
    .from(environmentSecrets)
    .where(
      and(
        eq(environmentSecrets.userId, values.userId),
        eq(environmentSecrets.name, values.name)
      )
    )
    .limit(1);
  if (existing[0]) {
    await db
      .update(environmentSecrets)
      .set({ encryptedValue: values.encryptedValue })
      .where(
        and(
          eq(environmentSecrets.id, existing[0].id),
          eq(environmentSecrets.userId, values.userId)
        )
      );
    return (
      await db
        .select()
        .from(environmentSecrets)
        .where(eq(environmentSecrets.id, existing[0].id))
        .limit(1)
    )[0];
  }
  await db.insert(environmentSecrets).values(values);
  return (
    await db
      .select()
      .from(environmentSecrets)
      .where(
        and(
          eq(environmentSecrets.userId, values.userId),
          eq(environmentSecrets.name, values.name)
        )
      )
      .limit(1)
  )[0];
}



export async function expireDailyCreditBuckets(userId?: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const candidates = userId
    ? await db.execute(sql`SELECT "userId" AS user_id, daily_balance, daily_expires_at FROM credit_wallets
        WHERE "userId" = ${userId} AND daily_balance > 0 AND (daily_expires_at IS NULL OR daily_expires_at <= now())`)
    : await db.execute(sql`SELECT "userId" AS user_id, daily_balance, daily_expires_at FROM credit_wallets
        WHERE daily_balance > 0 AND (daily_expires_at IS NULL OR daily_expires_at <= now())`);
  const rows = (candidates as unknown as { rows?: Array<{ user_id: number }> }).rows ?? [];
  let expired = 0;
  for (const candidate of rows) {
    await db.transaction(async tx => {
      const locked = await tx.execute(sql`SELECT daily_balance, purchased_balance, daily_expires_at
        FROM credit_wallets WHERE "userId" = ${candidate.user_id} FOR UPDATE`);
      const wallet = (locked as unknown as { rows?: Array<{ daily_balance: number; purchased_balance: number; daily_expires_at: Date | string | null }> }).rows?.[0];
      if (!wallet || Number(wallet.daily_balance) <= 0) return;
      const expiry = wallet.daily_expires_at ? new Date(wallet.daily_expires_at) : null;
      if (expiry && expiry.getTime() > Date.now()) return;
      const dailyAmount = Number(wallet.daily_balance);
      const purchasedBalance = Number(wallet.purchased_balance);
      await tx.execute(sql`UPDATE credit_wallets SET balance = ${purchasedBalance}, daily_balance = 0,
        daily_expires_at = NULL, "updatedAt" = now() WHERE "userId" = ${candidate.user_id}`);
      await tx.insert(creditTransactions).values({
        userId: candidate.user_id,
        amount: -dailyAmount,
        balanceAfter: purchasedBalance,
        kind: "expiry",
        description: "Unused subscription daily credits expired at the Africa/Lagos reset.",
        idempotencyKey: `daily-expiry:${candidate.user_id}:${expiry?.toISOString() ?? "missing-expiry"}`,
      });
      expired += dailyAmount;
    });
  }
  return { walletsChecked: rows.length, creditsExpired: expired };
}

export async function getCreditWallet(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await expireDailyCreditBuckets(userId);
  await db.insert(creditWallets).values({ userId, balance: 0 }).onConflictDoNothing({ target: creditWallets.userId });
  return (await db.select().from(creditWallets).where(eq(creditWallets.userId, userId)).limit(1))[0];
}

export async function listCreditTransactions(userId: number, limit = 50) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(creditTransactions).where(eq(creditTransactions.userId, userId)).orderBy(desc(creditTransactions.createdAt)).limit(Math.min(Math.max(limit, 1), 100));
}

export async function grantCredits(values: { userId: number; amount: number; description: string; idempotencyKey: string }) {
  if (!Number.isSafeInteger(values.amount) || values.amount <= 0) throw new Error("Credit grant must be a positive whole number");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const recipient = await db.select({ id: users.id }).from(users).where(eq(users.id, values.userId)).limit(1);
  if (!recipient[0]) throw new Error("Customer account not found");
  const prior = await db.select().from(creditTransactions).where(eq(creditTransactions.idempotencyKey, values.idempotencyKey)).limit(1);
  if (prior[0]) return prior[0];
  return db.transaction(async tx => {
    await tx.insert(creditWallets).values({ userId: values.userId, balance: 0 }).onConflictDoNothing({ target: creditWallets.userId });
    const updated = await tx.update(creditWallets).set({
      balance: sql`${creditWallets.balance} + ${values.amount}`,
      purchasedBalance: sql`${creditWallets.purchasedBalance} + ${values.amount}`,
      updatedAt: new Date(),
    }).where(eq(creditWallets.userId, values.userId)).returning({ balance: creditWallets.balance });
    if (!updated[0]) throw new Error("Credit wallet could not be updated");
    return (await tx.insert(creditTransactions).values({ userId: values.userId, amount: values.amount, balanceAfter: updated[0].balance, kind: "grant", description: values.description, idempotencyKey: values.idempotencyKey }).returning())[0];
  });
}

export async function debitCredits(values: { userId: number; amount: number; description: string; idempotencyKey: string }) {
  if (!Number.isSafeInteger(values.amount) || values.amount <= 0) throw new Error("Credit charge must be a positive whole number");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const prior = await db.select().from(creditTransactions).where(eq(creditTransactions.idempotencyKey, values.idempotencyKey)).limit(1);
  if (prior[0]) return prior[0];
  await expireDailyCreditBuckets(values.userId);
  return db.transaction(async tx => {
    await tx.insert(creditWallets).values({ userId: values.userId, balance: 0 }).onConflictDoNothing({ target: creditWallets.userId });
    const locked = await tx.execute(sql`SELECT daily_balance, purchased_balance, daily_expires_at
      FROM credit_wallets WHERE "userId" = ${values.userId} FOR UPDATE`);
    const wallet = (locked as unknown as { rows?: Array<{ daily_balance: number; purchased_balance: number; daily_expires_at: Date | string | null }> }).rows?.[0];
    if (!wallet) throw new Error("Credit wallet could not be loaded.");
    const allocation = calculateCreditDebit({
      dailyBalance: Number(wallet.daily_balance),
      purchasedBalance: Number(wallet.purchased_balance),
      dailyExpiresAt: wallet.daily_expires_at,
      amount: values.amount,
    });
    await tx.execute(sql`UPDATE credit_wallets SET balance = ${allocation.balance},
      daily_balance = ${allocation.dailyBalance}, purchased_balance = ${allocation.purchasedBalance},
      daily_expires_at = CASE WHEN ${allocation.dailyBalance} > 0 THEN daily_expires_at ELSE NULL END,
      "updatedAt" = now() WHERE "userId" = ${values.userId}`);
    return (await tx.insert(creditTransactions).values({
      userId: values.userId,
      amount: -values.amount,
      balanceAfter: allocation.balance,
      kind: "usage",
      description: values.description,
      idempotencyKey: values.idempotencyKey,
    }).returning())[0];
  });
}

export async function listPlatformUsers(limit = 100) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select({ id: users.id, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt, lastSignedIn: users.lastSignedIn }).from(users).orderBy(desc(users.createdAt)).limit(Math.min(Math.max(limit, 1), 200));
}


const splitKnowledgeText = (content: string) => {
  const normalized = content.replace(/\r/g, "").replace(/[ \t]+/g, " ").trim();
  const chunks: string[] = [];
  const size = 1400;
  const overlap = 180;
  for (let start = 0; start < normalized.length; start += size - overlap) {
    const chunk = normalized.slice(start, start + size).trim();
    if (chunk) chunks.push(chunk);
  }
  return chunks;
};

export async function createKnowledgeDocument(userId: number, title: string, content: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const document = (await db.insert(knowledgeDocuments).values({
    userId, title, sourceType: "text", updatedAt: new Date(),
  }).returning())[0];
  const chunks = splitKnowledgeText(content);
  if (chunks.length) {
    await db.insert(knowledgeChunks).values(chunks.map((chunk, chunkIndex) => ({
      documentId: document.id, userId, chunkIndex, content: chunk,
    })));
  }
  return { ...document, chunkCount: chunks.length };
}

export async function listKnowledgeDocuments(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select({
    id: knowledgeDocuments.id,
    title: knowledgeDocuments.title,
    sourceType: knowledgeDocuments.sourceType,
    createdAt: knowledgeDocuments.createdAt,
  }).from(knowledgeDocuments).where(eq(knowledgeDocuments.userId, userId))
    .orderBy(desc(knowledgeDocuments.updatedAt));
}

export async function deleteKnowledgeDocument(id: number, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(knowledgeDocuments).where(and(
    eq(knowledgeDocuments.id, id),
    eq(knowledgeDocuments.userId, userId),
  ));
  return { success: true };
}

export async function searchKnowledgeChunks(userId: number, query: string) {
  const db = await getDb();
  if (!db || query.trim().length < 3) return [];
  const result = await db.execute(sql`
    SELECT kd.title, kc.content,
      ts_rank(to_tsvector('english', kc.content), plainto_tsquery('english', ${query})) AS rank
    FROM knowledge_chunks kc
    INNER JOIN knowledge_documents kd ON kd.id = kc.document_id
    WHERE kc.user_id = ${userId}
      AND to_tsvector('english', kc.content) @@ plainto_tsquery('english', ${query})
    ORDER BY rank DESC
    LIMIT 5
  `);
  return (result.rows ?? []) as Array<{ title: string; content: string; rank: number }>;
}


export async function listChatSessions(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(chatSessions).where(eq(chatSessions.userId, userId)).orderBy(desc(chatSessions.lastAccessedAt)).limit(100);
  return rows.map(row => {
    let messages: unknown = [];
    try { messages = JSON.parse(row.messages); } catch { messages = []; }
    return { id: row.id, title: row.title, messages, archived: row.archived === 1, updatedAt: row.lastAccessedAt.getTime() };
  });
}

export async function saveChatSession(userId: number, input: { id: string; title: string; messages: unknown; archived?: boolean }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const now = new Date();
  await db.insert(chatSessions).values({
    userId, id: input.id, title: input.title.slice(0, 191),
    messages: JSON.stringify(input.messages), archived: input.archived ? 1 : 0,
    lastAccessedAt: now, updatedAt: now,
  }).onConflictDoUpdate({
    target: [chatSessions.userId, chatSessions.id],
    set: { title: input.title.slice(0, 191), messages: JSON.stringify(input.messages), archived: input.archived ? 1 : 0, lastAccessedAt: now, updatedAt: now },
  });
  return { success: true };
}

export async function deleteChatSession(userId: number, id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(chatSessions).where(and(eq(chatSessions.userId, userId), eq(chatSessions.id, id)));
  return { success: true };
}

/** Scheduled daily. Owner's account is explicitly excluded from inactivity deletion. */
export async function deleteInactiveChatSessions(ownerEmail: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const result = await db.execute(sql`
    DELETE FROM chat_sessions AS chats
    USING users
    WHERE chats.user_id = users.id
      AND chats.last_accessed_at < ${cutoff}
      AND ( ${ownerEmail.toLowerCase()} = '' OR lower(coalesce(users.email, '')) <> ${ownerEmail.toLowerCase()} )
  `);
  return { deleted: Number((result as any).rowCount ?? 0) };
}


export async function isEmailOptedOut(userId: number, email: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return true; // Fail closed: never auto-reply when the database is unavailable.
  const result = await db.execute(sql`SELECT 1 FROM email_opt_outs WHERE user_id = ${userId} AND email = ${email.trim().toLowerCase()} LIMIT 1`);
  return ((result as unknown as { rows?: unknown[] }).rows ?? []).length > 0;
}

export async function addEmailOptOut(userId: number, email: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.execute(sql`INSERT INTO email_opt_outs (user_id, email) VALUES (${userId}, ${email.trim().toLowerCase()}) ON CONFLICT (user_id, email) DO NOTHING`);
}

export async function listEmailOptOuts(userId: number): Promise<Array<{ id: number; email: string; createdAt: Date }>> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`SELECT id, email, created_at AS "createdAt" FROM email_opt_outs WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 200`);
  return ((result as unknown as { rows?: Array<{ id: number; email: string; createdAt: Date }> }).rows ?? []);
}
