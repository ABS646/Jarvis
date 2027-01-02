import type { Express } from "express";
import { serve } from "inngest/express";
import { processNextBackgroundJob } from "./worker";
import { inngest } from "./inngest-client";


const processBackgroundJob = inngest.createFunction(
  {
    id: "velto-process-background-job",
    name: "Process VELTO AI background job",
    retries: 3,
  },
  { event: "velto/background-job.queued" },
  async (rawContext: unknown) => {
    const { event, step } = rawContext as {
      event: { data: Record<string, unknown> };
      step: {
        run<T>(id: string, callback: () => Promise<T>): Promise<T>;
      };
    };
    const userId = Number(event.data.userId);
    const kind = typeof event.data.kind === "string" ? event.data.kind : "";
    if (!Number.isSafeInteger(userId) || userId < 1 || !kind) {
      throw new Error("Invalid VELTO background-job event.");
    }

    return step.run("process-queued-background-job", async () => {
      return processNextBackgroundJob({ userId, kind });
    });
  }
);

export const inngestFunctions = [processBackgroundJob];

export function registerInngestRoute(app: Express) {
  app.use("/api/inngest", serve({
    client: inngest,
    functions: inngestFunctions,
  }));
}
