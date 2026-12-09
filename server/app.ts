import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./_core/oauth";
import { publicPlatformScript } from "./_core/publicConfig";
import { appRouter } from "./routers";
import { createContext } from "./_core/context";
import { sdk } from "./_core/sdk";
import { processNextBackgroundJob } from "./worker";
import { serveStatic } from "./_core/static";
import { finishBackgroundJob, getBackgroundJobByIdempotencyKey, pingDatabase } from "./db";
import { verifyN8nSignature, type N8nCallbackBody } from "./n8n";
import { ENV } from "./_core/env";

type AppOptions = {
  serveFrontend?: boolean;
};

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ limit: "20mb", extended: true }));

  app.get("/api/health", async (_req, res) => {
    const aiProvider = ENV.geminiApiKey
      ? "Gemini"
      : ENV.aiGatewayApiKey
        ? "Vercel AI Gateway"
        : ENV.forgeApiUrl.trim() && ENV.forgeApiKey
          ? "Manus"
          : ENV.openAiApiKey
            ? "OpenAI-compatible"
            : null;
    try {
      const databaseConnected = await pingDatabase();
      res.status(databaseConnected ? 200 : 503).json({
        status: databaseConnected ? "ok" : "degraded",
        database: databaseConnected ? "connected" : "unavailable",
        api: "available",
        ai: { configured: Boolean(aiProvider), provider: aiProvider, liveInferenceTested: false },
        gateway: { configured: Boolean(ENV.aiGatewayApiKey) },
        checkedAt: new Date().toISOString(),
      });
    } catch (error) {
      console.error("[Health] Database check failed:", error instanceof Error ? error.message : "unknown error");
      res.status(503).json({
        status: "degraded",
        database: "unavailable",
        api: "available",
        ai: { configured: Boolean(aiProvider), provider: aiProvider, liveInferenceTested: false },
        gateway: { configured: Boolean(ENV.aiGatewayApiKey) },
        checkedAt: new Date().toISOString(),
      });
    }
  });

  app.post("/api/scheduled/worker", async (req, res) => {
    try {
      const user = await sdk.authenticateRequest(req);
      if (!user.isCron || !user.taskUid) {
        res.status(403).json({ error: "scheduled worker authentication required" });
        return;
      }
      const result = await processNextBackgroundJob();
      res.status(200).json({ ok: true, taskUid: user.taskUid, ...result });
    } catch (error) {
      console.error("[Worker] Scheduled run failed", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "scheduled worker failed" });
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

  // Keep parser and unexpected Express failures JSON-shaped for API clients.
  // tRPC handles its own procedure errors; this catches errors before tRPC runs.
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const statusValue = (error as { status?: unknown } | null)?.status;
    const statusCode = typeof statusValue === "number" && statusValue >= 400 && statusValue < 600
      ? statusValue
      : 500;
    const code = statusCode === 413
      ? "PAYLOAD_TOO_LARGE"
      : statusCode === 400
        ? "BAD_REQUEST"
        : "INTERNAL_SERVER_ERROR";
    const message = statusCode === 413
      ? "The request is too large. Reduce the attachment size and try again."
      : statusCode === 400
        ? "The request body could not be read. Check the submitted data and try again."
        : "The request could not be processed. Please try again.";
    console.error("[HTTP] Request failed", {
      statusCode,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    res.status(statusCode).json({ error: { code, message } });
  });

  return app;
}
