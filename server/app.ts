import express, { type Express } from "express";
import { sql } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./_core/oauth";
import { publicPlatformScript } from "./_core/publicConfig";
import { appRouter } from "./routers";
import { registerChatStreamRoute } from "./chat-stream";
import { registerVideoContentRoute } from "./video-content";
import { createContext } from "./_core/context";
import { processNextBackgroundJob, processOwnerGmailAutoReplies } from "./worker";
import { reconcileSettledCustomerCredits } from "./provider-usage";
import { serveStatic } from "./_core/static";
import { finishBackgroundJob, getBackgroundJobByIdempotencyKey, deleteInactiveChatSessions, getDb, listPlatformUsers } from "./db";
import { verifyN8nSignature, type N8nCallbackBody } from "./n8n";
import { handlePaystackWebhook, grantDueSubscriptionCredits } from "./paystack";

type AppOptions = {
  serveFrontend?: boolean;
};

const githubActionsJwks = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));

async function isAuthorizedScheduledWorker(req: express.Request): Promise<boolean> {
  const authorization = req.header("authorization") ?? "";
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authorization === `Bearer ${cronSecret}`) return true;
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, githubActionsJwks, {
      issuer: "https://token.actions.githubusercontent.com",
      audience: "jarvis-gmail-monitor",
    });
    return payload.repository === "ABS646/Jarvis"
      && payload.ref === "refs/heads/main"
      && payload.workflow_ref === "ABS646/Jarvis/.github/workflows/gmail-inbox-monitor.yml@refs/heads/main"
      && (payload.event_name === "schedule" || payload.event_name === "workflow_dispatch" || payload.event_name === "push");
  } catch {
    return false;
  }
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.use(express.json({
    limit: "20mb",
    verify: (req, _res, buffer) => {
      if (req.url === "/api/webhooks/paystack") {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
      }
    },
  }));
  app.use(express.urlencoded({ limit: "20mb", extended: true }));

  registerVideoContentRoute(app);

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

  app.post("/api/webhooks/paystack", async (req, res) => {
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody) {
      res.status(400).json({ error: "raw webhook body is required" });
      return;
    }
    try {
      const result = await handlePaystackWebhook({
        rawBody,
        signature: req.header("paystack-signature"),
        legacySignature: req.header("x-paystack-signature"),
      });
      res.status(200).json({ ok: true, ...result });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Paystack webhook failed.";
      if (message === "Invalid Paystack webhook signature.") {
        res.status(401).json({ error: "invalid webhook signature" });
        return;
      }
      console.error("[Paystack] Webhook processing failed", message);
      res.status(500).json({ error: "webhook processing failed" });
    }
  });

  registerChatStreamRoute(app);

  const runScheduledWorker = async (req: express.Request, res: express.Response) => {
    try {
      if (!(await isAuthorizedScheduledWorker(req))) {
        res.status(401).json({ error: "scheduled worker authentication required" });
        return;
      }
      let creditReconciliation = { checked: 0, settled: 0, reviewRequired: 0 };
      try {
        creditReconciliation = await reconcileSettledCustomerCredits(10);
      } catch (error) {
        console.error("[J.A.R.V.I.S billing] Scheduled customer-credit reconciliation failed", error instanceof Error ? error.message : "unknown error");
      }
      let subscriptionCredits = { checked: 0, granted: 0, date: "" };
      try {
        subscriptionCredits = await grantDueSubscriptionCredits();
      } catch (error) {
        console.error("[J.A.R.V.I.S billing] Daily subscription grant failed", error instanceof Error ? error.message : "unknown error");
      }
      const results: Array<Awaited<ReturnType<typeof processNextBackgroundJob>>> = [];
      const startedAt = Date.now();
      // Drain background jobs before the optional inbox monitor so Gmail polling
      // cannot consume the worker's execution window ahead of queued campaigns.
      // Campaign jobs
      // enqueue their next market batch as soon as the previous batch completes.
      let processed = 0;
      // Give the owner Lead Hunter exactly one city-sized worker invocation per
      // scheduled HTTP request. The next city remains queued for the next cron run.
      const configuredOwnerEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
      const platformAdmins = (await listPlatformUsers(200)).filter(user => user.role === "admin");
      const owner = configuredOwnerEmail
        ? platformAdmins.find(user => user.email?.trim().toLowerCase() === configuredOwnerEmail)
          ?? (platformAdmins.length === 1 ? platformAdmins[0] : undefined)
        : platformAdmins.length === 1 ? platformAdmins[0] : undefined;
      if (owner) {
        try {
          const leadHunterResult = await processNextBackgroundJob({ userId: owner.id, kind: "lead_hunter_campaign" });
          if (leadHunterResult.status !== "idle") {
            results.push(leadHunterResult);
            processed += 1;
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : "Lead Hunter scheduled worker failed.";
          try {
            const db = await getDb();
            if (db) await db.execute(sql`
              UPDATE lead_discovery_jobs
              SET status = 'error', last_error = ${message.slice(0, 2000)}, updated_at = now()
              WHERE user_id = ${owner.id} AND status = 'running'
            `);
          } catch (recordError) {
            console.error("[Lead Hunter] Could not persist scheduled worker error", recordError instanceof Error ? recordError.message : "unknown error");
          }
          console.error("[Lead Hunter] Scheduled city worker failed", { userId: owner.id, error: message });
          processed = 6;
        }
      }
      // Other background jobs can still run, but never consume a second city
      // from the same scheduled request.
      while (processed < 6 && Date.now() - startedAt < 45_000) {
        const result = await processNextBackgroundJob({ excludeKind: "lead_hunter_campaign" });
        if (result.status === "idle") break;
        results.push(result);
        processed += 1;
      }
      // The dedicated GitHub Actions OIDC monitor invokes this worker every five
      // minutes. Always poll the owner's lead-reply inbox after background work;
      // otherwise a busy queue can defer Gmail forever.
      const gmailAutoReply = await processOwnerGmailAutoReplies();
      res.status(200).json({ ok: true, gmailAutoReply, creditReconciliation, subscriptionCredits, processed: results.filter(result => result.status !== "idle").length, results });
    } catch (error) {
      console.error("[Worker] Scheduled run failed", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "scheduled worker failed" });
    }
  };
  app.get("/api/scheduled/worker", runScheduledWorker);
  app.post("/api/scheduled/worker", runScheduledWorker);

  app.get("/api/scheduled/chat-retention", async (req, res) => {
    try {
      const cronSecret = process.env.CRON_SECRET;
      if (!cronSecret || req.header("authorization") !== `Bearer ${cronSecret}`) {
        res.status(403).json({ error: "scheduled retention authentication required" });
        return;
      }
      const result = await deleteInactiveChatSessions(process.env.ADMIN_EMAIL ?? "imamudeenmuhammad646@gmail.com");
      res.status(200).json({ ok: true, ...result });
    } catch (error) {
      console.error("[Chat retention] Scheduled cleanup failed", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "scheduled chat cleanup failed" });
    }
  });

  app.post("/api/webhooks/n8n", async (req, res) => {
    try {
      const body = req.body as N8nCallbackBody;
      const serialized = JSON.stringify(body);
      if (!verifyN8nSignature(serialized, req.header("X-JARVIS-Signature"))) {
        res.status(401).json({ error: "invalid webhook signature" });
        return;
      }
      if (!body?.idempotencyKey || !["succeeded", "failed"].includes(body.status)) {
        res.status(400).json({ error: "invalid callback payload" });
        return;
      }
      const job = await getBackgroundJobByIdempotencyKey(body.idempotencyKey);
      if (!job) {
        res.status(404).json({ error: "background job not found" });
        return;
      }
      await finishBackgroundJob(job.id, body.status, body.error, body.result === undefined ? undefined : JSON.stringify(body.result));
      res.status(200).json({ ok: true });
    } catch (error) {
      console.error("[n8n] Callback failed", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "callback processing failed" });
    }
  });

  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });

  registerOAuthRoutes(app);

  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  if (options.serveFrontend) {
    serveStatic(app);
  }

  return app;
}
