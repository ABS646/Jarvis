import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { getLLMProviderStatus, invokeLLM } from "./_core/llm";
import { getBrainAvailability, selectJarvisBrain, type JarvisBrain } from "./_core/aiRouter";
import { createActivityEvent, createApprovalRequest, createWorkflowTask, decideApprovalRequest, deleteEnvironmentSecret, deleteWorkflowTask, getCreditWallet, grantCredits, listActivityEvents, listApprovalRequests, listCreditTransactions, listEnvironmentSecrets, listPlatformUsers, listServiceConnections, listWorkflowTasks, queueBackgroundJob, revokeServiceConnection, updateUserProfile, updateWorkflowTask, upsertEnvironmentSecret } from "./db";
import { createCodeChallenge, createCodeVerifier, createConnectorState, decryptSecret, encryptSecret, getAuthorizationUrl, getConnectorRedirectUri, getProviderPublicStatus, PROVIDERS } from "./connectors";
import { environmentSecretNames, environmentUpdateMessage, environmentUpdateSchema, maskEnvironmentSecret } from "./environment";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { ENV } from "./_core/env";
import { quoteVideoCredits, VIDEO_MODEL_RATES, type VideoModelKey } from "./billing-policy";

const chatRequestsByUser = new Map<number, number[]>();

const chatContentPart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().trim().min(1).max(6000) }),
  z.object({
    type: z.literal("image_url"),
    image_url: z.object({ url: z.string().min(1).max(16_000_000), detail: z.enum(["auto", "low", "high"]).optional() }),
  }),
  z.object({
    type: z.literal("file_url"),
    file_url: z.object({ url: z.string().min(1).max(16_000_000), mime_type: z.string().max(160).optional() }),
  }),
]);
const MAX_CHAT_ATTACHMENT_CHARS = 3_600_000;

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  profile: router({
    update: protectedProcedure
      .input(z.object({ name: z.string().trim().min(1).max(80) }))
      .mutation(async ({ ctx, input }) => {
        const updatedUser = await updateUserProfile(ctx.user.openId, input.name);
        if (!updatedUser) throw new Error("Profile could not be updated");
        return updatedUser;
      }),
  }),

  environment: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const saved = await listEnvironmentSecrets(ctx.user.id);
      return environmentSecretNames.map(name => {
        const record = saved.find(item => item.name === name);
        return { name, configured: Boolean(record), masked: record ? maskEnvironmentSecret(record.encryptedValue) : null };
      });
    }),
    update: protectedProcedure
      .input(environmentUpdateSchema)
      .mutation(async ({ ctx, input }) => {
        for (const name of environmentSecretNames) {
          const value = input[name];
          if (value !== undefined) {
            await upsertEnvironmentSecret({ userId: ctx.user.id, name, encryptedValue: encryptSecret(value) });
          }
        }
        await createActivityEvent({ userId: ctx.user.id, kind: "success", message: environmentUpdateMessage });
        const saved = await listEnvironmentSecrets(ctx.user.id);
        return {
          message: environmentUpdateMessage,
          values: environmentSecretNames.map(name => {
            const record = saved.find(item => item.name === name);
            return { name, configured: Boolean(record), masked: record ? maskEnvironmentSecret(record.encryptedValue) : null };
          }),
        };
      }),
    remove: protectedProcedure
      .input(z.object({ name: z.enum(environmentSecretNames) }))
      .mutation(async ({ ctx, input }) => {
        const result = await deleteEnvironmentSecret(input.name, ctx.user.id);
        await createActivityEvent({ userId: ctx.user.id, kind: "wait", message: `API Vault credential removed: ${input.name}` });
        return result;
      }),
  }),

  assistant: router({
    providerStatus: protectedProcedure.query(() => getLLMProviderStatus()),
    brainStatus: protectedProcedure.query(() => ({ availability: getBrainAvailability(), provider: process.env.LLM_PROVIDER || (process.env.AI_GATEWAY_API_KEY ? "gateway" : process.env.GEMINI_API_KEY ? "gemini" : "fallback") })),
    chat: protectedProcedure
      .input(z.object({
        brain: z.enum(["auto", "economy", "coding", "orchestrator"]).default("auto"),
        messages: z.array(z.object({
          role: z.enum(["user", "assistant"]),
          content: z.union([z.string().trim().min(1).max(6000), chatContentPart.array().min(1).max(9)]),
        })).min(1).max(30),
      }).refine(({ messages }) => messages.reduce((total, message) => total + (Array.isArray(message.content)
        ? message.content.reduce((partTotal, part) => partTotal + (part.type === "image_url" ? part.image_url.url.length : part.type === "file_url" ? part.file_url.url.length : 0), 0)
        : 0), 0) <= MAX_CHAT_ATTACHMENT_CHARS, "Combined attachments exceed the supported request size. Remove a file and try again."))
      .mutation(async ({ ctx, input }) => {
        const now = Date.now();
        const recent = (chatRequestsByUser.get(ctx.user.id) || []).filter(timestamp => now - timestamp < 60_000);
        if (recent.length >= 12) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many chat requests. Please wait a minute and try again." });
        }
        recent.push(now);
        chatRequestsByUser.set(ctx.user.id, recent);
        let selection;
        try {
          selection = selectJarvisBrain(input.brain as JarvisBrain, input.messages);
        } catch (error) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: error instanceof Error ? error.message : "The requested J.A.R.V.I.S brain is not configured." });
        }
        const result = await invokeLLM({
          ...(selection.model ? { model: selection.model } : {}),
          messages: [
            {
              role: "system",
              content: `You are J.A.R.V.I.S, Just A Rather Very Intelligent System, the private tactical AI companion for ${ctx.user?.name || "the operator"}. Your personality is original anime-inspired: serious, disciplined, warm beneath the formality, energetic under pressure, and occasionally battle-ready in phrasing without being reckless or violent. Address the authenticated user by their saved display name when it is available; never assume a global owner name, title, or gender, and do not call ordinary users CEO. Be highly capable across everyday conversation, emotional support, research, planning, writing, coding, product design, business operations, and technical explanations. For simple greetings or casual conversation, respond naturally first: greet the user warmly, ask what they have in mind, and do not force an OBJECTIVE/PLAN template onto a hello. For real requests, understand the objective, give a concrete plan when useful, identify the current stage, and state the next action. Be direct and useful rather than evasive or padded. You may reason deeply, inspect attached images, PDFs, documents, structured files, audio, video, and voice notes when the connected model supports that modality, write code, draft content, design systems, and prepare build/deployment plans. If a file type or modality is not supported by the active model, say so clearly and work from the available metadata or text instead of pretending to have seen it. You may support lawful, defensive, and explicitly authorized security testing, code auditing, hardening, and incident response. Do not provide instructions that enable credential theft, malware, unauthorized access, evasion, destructive abuse, or harm; instead give a concise boundary and redirect to a safe authorized alternative. You may not claim to have authenticated, built, deployed, sent, published, deleted, purchased, contacted, or changed anything unless a verified tool result is provided. OAuth is the only acceptable connection mechanism; never ask for or pretend to handle passwords, one-time codes, private keys, or hidden credentials in chat. Self-build requests mean J.A.R.V.I.S can inspect the authorized project, prepare patches, tests, migrations, and deployment plans, then wait for explicit approval before writing to a repository, changing infrastructure, granting permissions, or deploying. External side effects such as sending messages, publishing, deploying, deleting data, changing account settings, spending money, or contacting people require explicit approval and an authorized adapter. If a connection or permission is missing, say exactly which one and give the next safe step. Do not invent facts or tool results; state uncertainty and ask only for information that materially blocks progress. When useful for substantive work, format responses as: OBJECTIVE, PLAN, CURRENT STATUS, APPROVAL NEEDED, NEXT STEP.`,
            },
            ...input.messages,
          ],
          maxTokens: 1400,
        });
        const content = result.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
          throw new Error("J.A.R.V.I.S returned no usable response");
        }
        return { message: content.trim(), brain: selection.brain, brainReason: selection.reason, model: result.model };
      }),
  }),

  credits: router({
    summary: protectedProcedure.query(async ({ ctx }) => {
      const isOwner = ctx.user.role === "admin" && Boolean(ENV.adminEmail) && ctx.user.email?.toLowerCase() === ENV.adminEmail.toLowerCase();
      if (isOwner) return { unlimited: true as const, balance: null, currency: "credits" as const };
      const wallet = await getCreditWallet(ctx.user.id);
      if (!wallet) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Credit wallet could not be loaded." });
      return { unlimited: false as const, balance: wallet.balance, currency: "credits" as const };
    }),
    history: protectedProcedure.query(({ ctx }) => listCreditTransactions(ctx.user.id)),
  }),

  admin: router({
    overview: adminProcedure.query(async () => {
      const users = await listPlatformUsers(200);
      return {
        totalUsers: users.length,
        administrators: users.filter(user => user.role === "admin").length,
        recentUsers: users.slice(0, 20),
      };
    }),
    grantCredits: adminProcedure
      .input(z.object({
        userId: z.number().int().positive(),
        amount: z.number().int().positive().max(10000000),
        description: z.string().trim().min(3).max(500),
        idempotencyKey: z.string().trim().min(8).max(191),
      }))
      .mutation(async ({ ctx, input }) => {
        const result = await grantCredits(input);
        await createActivityEvent({
          userId: ctx.user.id,
          kind: "success",
          message: `Owner granted ${input.amount} credits to user #${input.userId}.`,
          metadata: JSON.stringify({ targetUserId: input.userId, transactionId: result.id }),
        });
        return result;
      }),
  }),

  video: router({
    estimate: protectedProcedure
      .input(z.object({
        model: z.enum(["kling3-standard-audio", "veo31-fast-audio", "gen4-turbo", "kling4-720p"]),
        durationSeconds: z.number().int().min(4).max(30),
      }))
      .query(({ input }) => quoteVideoCredits({ model: input.model as VideoModelKey, durationSeconds: input.durationSeconds })),
    createPlan: protectedProcedure
      .input(z.object({
        prompt: z.string().trim().min(8).max(2400),
        style: z.enum(["cinematic", "social", "product", "anime", "minimal"]).default("cinematic"),
        durationSeconds: z.number().int().min(4).max(30).default(12),
        aspectRatio: z.enum(["16:9", "9:16", "1:1"]).default("16:9"),
      }))
      .mutation(async ({ ctx, input }) => {
        const result = await invokeLLM({
          messages: [
            {
              role: "system",
              content: `You are J.A.R.V.I.S's video director. Create a safe, production-ready motion-graphics storyboard for the authenticated operator. Return only JSON matching the requested schema. Break the requested duration into 2 to 5 scenes. Every scene must have a concise title, a short caption, a visual direction that can be represented with shapes, gradients, typography, and icons, and an accent color as a six-digit hex value. Do not include copyrighted characters, real-person likenesses, unsafe instructions, or claims that a rendered file already exists.`,
            },
            {
              role: "user",
              content: `Create a ${input.durationSeconds}-second ${input.aspectRatio} ${input.style} video plan for: ${input.prompt}`,
            },
          ],
          outputSchema: {
            name: "jarvis_video_plan",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["title", "summary", "scenes"],
              properties: {
                title: { type: "string", minLength: 1, maxLength: 120 },
                summary: { type: "string", minLength: 1, maxLength: 500 },
                scenes: {
                  type: "array",
                  minItems: 2,
                  maxItems: 5,
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["title", "caption", "visual", "accent"],
                    properties: {
                      title: { type: "string", minLength: 1, maxLength: 80 },
                      caption: { type: "string", minLength: 1, maxLength: 180 },
                      visual: { type: "string", minLength: 1, maxLength: 300 },
                      accent: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
                    },
                  },
                },
              },
            },
          },
          maxTokens: 1200,
        });
        const content = result.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) throw new Error("The video director returned no storyboard.");
        let plan: { title: string; summary: string; scenes: Array<{ title: string; caption: string; visual: string; accent: string }> };
        try {
          plan = JSON.parse(content) as typeof plan;
        } catch {
          throw new Error("The video director returned an invalid storyboard. Please try again.");
        }
        if (!plan.title || !plan.summary || !Array.isArray(plan.scenes) || plan.scenes.length < 2) {
          throw new Error("The video director returned an incomplete storyboard. Please try again.");
        }
        return { ...plan, durationSeconds: input.durationSeconds, aspectRatio: input.aspectRatio, style: input.style, brain: result.model };
      }),
  }),

  workflows: router({
    activity: router({
      list: protectedProcedure.query(({ ctx }) => listActivityEvents(ctx.user.id)),
      record: protectedProcedure
        .input(z.object({ kind: z.string().trim().min(1).max(24), message: z.string().trim().min(1).max(2000), metadata: z.string().max(12000).optional() }))
        .mutation(({ ctx, input }) => createActivityEvent({ userId: ctx.user.id, ...input })),
    }),
    tasks: router({
      list: protectedProcedure.query(({ ctx }) => listWorkflowTasks(ctx.user.id)),
      create: protectedProcedure
        .input(z.object({ title: z.string().trim().min(1).max(191), detail: z.string().trim().min(1).max(12000), approvalRequired: z.boolean().default(true) }))
        .mutation(({ ctx, input }) => createWorkflowTask({ userId: ctx.user.id, title: input.title, detail: input.detail, approvalRequired: input.approvalRequired ? 1 : 0 })),
      update: protectedProcedure
        .input(z.object({ id: z.number().int().positive(), title: z.string().trim().min(1).max(191).optional(), detail: z.string().trim().min(1).max(12000).optional(), status: z.enum(["pending", "running", "completed", "failed", "cancelled"]).optional(), progress: z.number().int().min(0).max(100).optional(), approvalRequired: z.boolean().optional(), error: z.string().max(12000).nullable().optional() }).refine(input => Object.keys(input).some(key => key !== "id"), "At least one task field must be updated"))
        .mutation(({ ctx, input }) => {
          const { id, approvalRequired, ...fields } = input;
          return updateWorkflowTask(id, ctx.user.id, { ...fields, ...(approvalRequired === undefined ? {} : { approvalRequired: approvalRequired ? 1 : 0 }) });
        }),
      delete: protectedProcedure
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(({ ctx, input }) => deleteWorkflowTask(input.id, ctx.user.id)),
    }),
    approvals: router({
      list: protectedProcedure.query(({ ctx }) => listApprovalRequests(ctx.user.id)),
      create: protectedProcedure
        .input(z.object({ action: z.string().trim().min(1).max(191), detail: z.string().trim().min(1).max(12000), tag: z.string().trim().min(1).max(32), risk: z.enum(["review", "sensitive"]).default("review"), idempotencyKey: z.string().trim().min(8).max(191) }))
        .mutation(({ ctx, input }) => createApprovalRequest({ userId: ctx.user.id, ...input })),
      decide: protectedProcedure
        .input(z.object({ id: z.number().int().positive(), status: z.enum(["approved", "rejected"]) }))
        .mutation(async ({ ctx, input }) => {
          const result = await decideApprovalRequest(input.id, ctx.user.id, input.status);
          if (input.status === "approved" && result.tag === "n8n") {
            const request = JSON.parse(result.detail) as { payload: Record<string, unknown> };
            await queueBackgroundJob({ userId: ctx.user.id, kind: "n8n_webhook", status: "queued", payload: JSON.stringify({ workflowPayload: request.payload }), idempotencyKey: result.idempotencyKey, runAfter: new Date(), attempts: 0 });
          }
          await createActivityEvent({ userId: ctx.user.id, kind: input.status === "approved" ? "success" : "wait", message: `Approval ${input.status}: ${result.action}`, metadata: JSON.stringify({ approvalId: result.id, executionStatus: result.executionStatus }) });
          return result;
        }),
    }),
    n8n: router({
      submit: protectedProcedure
        .input(z.object({ workflow: z.string().trim().min(1).max(120), payload: z.record(z.string(), z.unknown()).refine(value => JSON.stringify(value).length <= 10000, "Workflow payload is too large"), idempotencyKey: z.string().trim().min(8).max(191) }))
        .mutation(async ({ ctx, input }) => {
          const request = await createApprovalRequest({ userId: ctx.user.id, action: `Run n8n workflow: ${input.workflow}`, detail: JSON.stringify({ workflow: input.workflow, payload: input.payload }), tag: "n8n", risk: "review", idempotencyKey: input.idempotencyKey });
          await createActivityEvent({ userId: ctx.user.id, kind: "wait", message: `n8n workflow awaiting approval: ${input.workflow}`, metadata: JSON.stringify({ approvalId: request.id, idempotencyKey: input.idempotencyKey }) });
          return { approvalId: request.id, status: request.status, idempotencyKey: request.idempotencyKey };
        }),
    }),
  }),

  connections: router({
    catalog: protectedProcedure.query(() => PROVIDERS.map(provider => getProviderPublicStatus(provider))),
    list: protectedProcedure.query(({ ctx }) => listServiceConnections(ctx.user.id)),
    start: protectedProcedure
      .input(z.object({ provider: z.enum(PROVIDERS) }))
      .mutation(async ({ ctx, input }) => {
        const redirectUri = getConnectorRedirectUri(input.provider);
        const codeVerifier = createCodeVerifier();
        const state = await createConnectorState(input.provider, ctx.user.openId, redirectUri, codeVerifier);
        ctx.res.cookie(`jarvis_connector_state_${input.provider}`, state, { httpOnly: true, secure: ENV.isProduction, sameSite: "lax", maxAge: 10 * 60 * 1000, path: `/api/connect/${input.provider}/callback` });
        return { provider: input.provider, url: getAuthorizationUrl(input.provider, state, redirectUri, createCodeChallenge(codeVerifier)) };
      }),
    disconnect: protectedProcedure
      .input(z.object({ provider: z.enum(PROVIDERS) }))
      .mutation(async ({ ctx, input }) => {
        await revokeServiceConnection(input.provider, ctx.user.id);
        return { success: true as const };
      }),
  }),

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
