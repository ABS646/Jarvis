import type { Express, Request, Response } from "express";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { Readable } from "node:stream";
import { createContext } from "./_core/context";
import { listActivityEvents } from "./db";

export function registerVideoContentRoute(app: Express) {
  app.get("/api/video/content", async (req: Request, res: Response) => {
    try {
      const context = await createContext({ req, res, info: {} as CreateExpressContextOptions["info"] });
      if (!context.user) return void res.status(401).json({ error: "Please sign in again." });
      const jobId = String(req.query.jobId ?? "");
      if (!/^gen-vid-[\\w-]+$/.test(jobId)) return void res.status(404).json({ error: "Video not found." });
      const owned = (await listActivityEvents(context.user.id, 200)).some(event => {
        if (event.kind !== "video_job" || !event.metadata) return false;
        try { return JSON.parse(event.metadata).jobId === jobId; } catch { return false; }
      });
      if (!owned) return void res.status(404).json({ error: "Video not found." });
      const apiKey = process.env.OPENROUTER_API_KEY?.trim();
      if (!apiKey) return void res.status(503).json({ error: "Video provider is not configured." });
      const upstream = await fetch(`https://openrouter.ai/api/v1/videos/${encodeURIComponent(jobId)}/content?index=0`, {
        headers: { authorization: `Bearer ${apiKey}` },
      });
      if (!upstream.ok || !upstream.body) return void res.status(502).json({ error: "Video not ready." });
      res.setHeader("content-type", upstream.headers.get("content-type") ?? "video/mp4");
      res.setHeader("cache-control", "private, max-age=3600");
      Readable.fromWeb(upstream.body as any).on("error", () => res.destroy()).pipe(res);
    } catch (error) {
      console.error("[video content]", error);
      if (!res.headersSent) res.status(500).json({ error: "Could not load video." });
    }
  });
}
