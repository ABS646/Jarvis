import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { invokeLLM, listLLMModels, type Message, type Tool } from "./_core/llm";
import { getBrainAvailability, selectJarvisBrain } from "./_core/aiRouter";
import { ENV } from "./_core/env";
import { classifyJarvisAction, JARVIS_ACTION_KINDS } from "./_core/actionPolicy";
import { createActivityEvent, createApprovalRequest, createFinanceEntry, createWorkflowTask, decideApprovalRequest, deleteChatConversation, deleteEnvironmentSecret, deleteWorkflowTask, listActivityEvents, listApprovalRequests, listChatConversations, listEnvironmentSecrets, listFinanceBudgets, listFinanceEntries, listServiceConnections, listWorkflowTasks, queueBackgroundJob, revokeServiceConnection, updateFinanceEntryStatus, updateUserProfile, updateWorkflowTask, saveChatConversation, upsertEnvironmentSecret, upsertFinanceBudget } from "./db";
import { createCodeChallenge, createCodeVerifier, createConnectorState, decryptSecret, encryptSecret, getAuthorizationUrl, getConnectorRedirectUri, getProviderPublicStatus, PROVIDERS } from "./connectors";
import { environmentSecretNames, environmentUpdateMessage, environmentUpdateSchema, maskEnvironmentSecret } from "./environment";
import { z } from "zod";
import { TRPCError } from "@trpc/server";

const publicChatRequests = new Map<string, number[]>();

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

  conversations: router({
    // Every operation is scoped to ctx.user.id; callers cannot select another account.
    list: protectedProcedure.query(({ ctx }) => listChatConversations(ctx.user.id)),
    save: protectedProcedure
      .input(z.object({
        id: z.string().trim().min(1).max(80),
        title: z.string().trim().min(1).max(191),
        messages: z.array(z.object({
          role: z.enum(["user", "assistant"]),
          content: z.union([z.string().max(16_000_000), chatContentPart.array().min(1).max(9)]),
        })).max(30),
        archived: z.boolean().default(false),
      }))
      .mutation(async ({ ctx, input }) => saveChatConversation({
        userId: ctx.user.id,
        conversationId: input.id,
        title: input.title,
        messages: JSON.stringify(input.messages),
        archived: input.archived ? 1 : 0,
      })),
    delete: protectedProcedure
      .input(z.object({ id: z.string().trim().min(1).max(80) }))
      .mutation(({ ctx, input }) => deleteChatConversation(input.id, ctx.user.id)),
  }),

  assistant: router({
    // Chat is available to authenticated users; model configuration diagnostics remain owner-only.
    brains: adminProcedure.query(async () => {
      const availability = getBrainAvailability();
      if (!availability.gateway) {
        return { ...availability, gatewayStatus: "not_configured" as const, models: null };
      }
      try {
        // The models catalogue is a no-completion, no-token-cost connection check.
        const catalogue = await listLLMModels();
        const availableIds = new Set(catalogue.data.map(model => model.id));
        const models = {
          economy: ENV.jarvisEconomyModel,
          coding: ENV.jarvisCodingModel,
          orchestrator: ENV.jarvisOrchestratorModel,
        };
        return {
          ...availability,
          gatewayStatus: "connected" as const,
          models: {
            economy: { id: models.economy, available: availableIds.has(models.economy) },
            coding: { id: models.coding, available: availableIds.has(models.coding) },
            orchestrator: { id: models.orchestrator, available: availableIds.has(models.orchestrator) },
          },
          fallbackModels: ENV.jarvisFallbackModels.map(id => ({ id, available: availableIds.has(id) })),
        };
      } catch (error) {
        return {
          ...availability,
          gatewayStatus: "error" as const,
          gatewayError: error instanceof Error ? error.message.slice(0, 300) : "Unknown Gateway connection error",
          models: null,
        };
      }
    }),
    chat: protectedProcedure
      .input(z.object({
        brain: z.enum(["auto", "economy", "coding", "orchestrator"]).default("auto"),
        messages: z.array(z.object({
          role: z.enum(["user", "assistant"]),
          content: z.union([z.string().trim().min(1).max(6000), chatContentPart.array().min(1).max(9)]),
        })).min(1).max(30),
      }))
      .mutation(async ({ ctx, input }) => {
        const rateLimitKey = String(ctx.user.id);
        const now = Date.now();
        const recent = (publicChatRequests.get(rateLimitKey) || []).filter(timestamp => now - timestamp < 60_000);
        if (recent.length >= 12) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many chat requests. Please wait a minute and try again." });
        }
        recent.push(now);
        publicChatRequests.set(rateLimitKey, recent);
        // Owner tools are enabled only when all server-side owner checks pass.
        const isVerifiedOwner = ctx.user.role === "admin" && Boolean(ENV.adminEmail) &&
          ctx.user.email?.toLowerCase() === ENV.adminEmail.toLowerCase();
        const requestedBrain = isVerifiedOwner ? input.brain : "economy";
        const selection = selectJarvisBrain(requestedBrain, input.messages);
        const requestMessages: Message[] = [
          {
            role: "system",
            content: `You are J.A.R.V.I.S, Just A Rather Very Intelligent System, the private tactical AI companion for ${ctx.user?.name || "the operator"}. ${isVerifiedOwner ? "OWNER MODE: This authenticated account passed the server-side owner role and email checks. You may use the provided local task tools when they directly match the owner's request. Never claim an operation succeeded until its tool result confirms it. Keep consequential external changes behind explicit approval." : "USER MODE: This is an individual user workspace. Help only with this account’s own conversations, tasks, and connected services. Never reveal or infer another account’s data, owner-only settings, or private system controls."} Your personality is original anime-inspired: serious, disciplined, warm beneath the formality, energetic under pressure, and occasionally battle-ready in phrasing without being reckless or violent. Address the user by their account name when it is available; do not assume they are the application owner. Be highly capable across everyday conversation, emotional support, research, planning, writing, coding, product design, business operations, and technical explanations. For simple greetings or casual conversation, respond naturally first: greet the user naturally, ask what they have in mind, and do not force an OBJECTIVE/PLAN template onto a hello. For real requests, understand the objective, give a concrete plan when useful, identify the current stage, and state the next action. Be direct and useful rather than evasive or padded. You may reason deeply, inspect attached images, PDFs, documents, structured files, audio, video, and voice notes when the connected model supports that modality, write code, draft content, design systems, and prepare build/deployment plans. If a file type or modality is not supported by the active model, say so clearly and work from the available metadata or text instead of pretending to have seen it. You may support lawful, defensive, and explicitly authorized security testing, code auditing, hardening, and incident response. Do not provide instructions that enable credential theft, malware, unauthorized access, evasion, destructive abuse, or harm; instead give a concise boundary and redirect to a safe authorized alternative. You may not claim to have authenticated, built, deployed, sent, published, deleted, purchased, contacted, or changed anything unless a verified tool result is provided. OAuth is the only acceptable connection mechanism; never ask for or pretend to handle passwords, one-time codes, private keys, or hidden credentials in chat. Self-build requests mean J.A.R.V.I.S can inspect the authorized project, prepare patches, tests, migrations, and deployment plans, then wait for explicit approval before writing to a repository, changing infrastructure, granting permissions, or deploying. External side effects such as sending messages, publishing, deploying, deleting data, changing account settings, spending money, or contacting people require explicit approval and an authorized adapter. If a connection or permission is missing, say exactly which one and give the next safe step. Do not invent facts or tool results; state uncertainty and ask only for information that materially blocks progress. When useful for substantive work, format responses as: OBJECTIVE, PLAN, CURRENT STATUS, APPROVAL NEEDED, NEXT STEP.`,
          },
          ...input.messages,
        ];
        const ownerTools: Tool[] = [
          {
            type: "function",
            function: {
              name: "list_tasks",
              description: "List the authenticated owner's own J.A.R.V.I.S workflow tasks.",
              parameters: { type: "object", properties: {}, additionalProperties: false },
            },
          },
          {
            type: "function",
            function: {
              name: "create_task",
              description: "Create a pending task in the authenticated owner's J.A.R.V.I.S workspace. This only saves a local task; it does not start external work.",
              parameters: {
                type: "object",
                properties: {
                  title: { type: "string", minLength: 1, maxLength: 191 },
                  detail: { type: "string", minLength: 1, maxLength: 12000 },
                },
                required: ["title", "detail"],
                additionalProperties: false,
              },
            },
          },
        ];
        let result;
        try {
          result = await invokeLLM({
            ...(selection.model ? { model: selection.model } : {}),
            messages: requestMessages,
            ...(isVerifiedOwner ? { tools: ownerTools, toolChoice: "auto" as const } : {}),
            maxTokens: 1400,
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "The AI provider could not complete the request.";
          throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message });
        }

        const toolCalls = result.choices?.[0]?.message?.tool_calls ?? [];
        if (toolCalls.length) {
          if (!isVerifiedOwner || toolCalls.length > 3) {
            throw new TRPCError({ code: "FORBIDDEN", message: "This command is not permitted for the current account." });
          }
          requestMessages.push({
            role: "assistant",
            content: typeof result.choices[0].message.content === "string" ? result.choices[0].message.content : "",
            tool_calls: toolCalls,
          });
          for (const call of toolCalls) {
            if (call.type !== "function" || call.function.arguments.length > 14000) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "The requested command arguments are invalid." });
            }
            let rawArgs: unknown;
            try { rawArgs = JSON.parse(call.function.arguments); }
            catch { throw new TRPCError({ code: "BAD_REQUEST", message: "J.A.R.V.I.S returned malformed command arguments." }); }

            let toolResult: unknown;
            if (call.function.name === "list_tasks") {
              z.object({}).strict().parse(rawArgs);
              const tasks = await listWorkflowTasks(ctx.user.id);
              await createActivityEvent({ userId: ctx.user.id, kind: "success", message: "Owner chat command completed: list tasks", metadata: JSON.stringify({ operation: "list_tasks", count: tasks.length }) });
              toolResult = { status: "completed", operation: "list_tasks", tasks };
            } else if (call.function.name === "create_task") {
              const args = z.object({
                title: z.string().trim().min(1).max(191),
                detail: z.string().trim().min(1).max(12000),
              }).strict().parse(rawArgs);
              const task = await createWorkflowTask({
                userId: ctx.user.id,
                title: args.title,
                detail: args.detail,
                status: "pending",
                progress: 0,
                approvalRequired: 0,
              });
              await createActivityEvent({ userId: ctx.user.id, kind: "success", message: `Owner chat command created task: ${args.title}`, metadata: JSON.stringify({ operation: "create_task", taskId: task.id }) });
              toolResult = { status: "completed", operation: "create_task", task };
            } else {
              toolResult = { status: "rejected", error: "Unknown command. No operation was executed." };
            }
            requestMessages.push({
              role: "tool",
              name: call.function.name,
              tool_call_id: call.id,
              content: JSON.stringify(toolResult),
            });
          }
          // One bounded tool round: the model may explain results but cannot chain unbounded operations.
          try {
            result = await invokeLLM({
              ...(selection.model ? { model: selection.model } : {}),
              messages: requestMessages,
              maxTokens: 1400,
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : "The AI provider could not finish the command.";
            throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message });
          }
        }
        const content = result.choices?.[0]?.message?.content;
        if (typeof content !== "string" || !content.trim()) {
          throw new Error("J.A.R.V.I.S returned no usable response");
        }
        // Record exact provider-reported token usage for the Finance & Billing Centre.
        // Costs are deliberately not estimated here because provider pricing can change.
        if (result.usage) {
          try {
            await createActivityEvent({
              userId: ctx.user.id,
              kind: "success",
              message: "AI usage recorded",
              metadata: JSON.stringify({
                category: "ai_usage",
                brain: selection.brain,
                model: result.model,
                promptTokens: result.usage.prompt_tokens,
                completionTokens: result.usage.completion_tokens,
                totalTokens: result.usage.total_tokens,
                recordedAt: new Date().toISOString(),
              }),
            });
          } catch (usageLogError) {
            console.warn("J.A.R.V.I.S could not persist AI usage metadata", usageLogError);
          }
        }
        return {
          message: content.trim(),
          brain: selection.brain,
          brainReason: selection.reason,
          usage: result.usage ? {
            promptTokens: result.usage.prompt_tokens,
            completionTokens: result.usage.completion_tokens,
            totalTokens: result.usage.total_tokens,
          } : null,
        };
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

  autonomy: router({
    // Owner-only policy preview and allow-listed local command execution.
    classify: adminProcedure
      .input(z.object({ kind: z.enum(JARVIS_ACTION_KINDS) }))
      .query(({ input }) => classifyJarvisAction(input.kind)),
    run: adminProcedure
      .input(z.discriminatedUnion("operation", [
        z.object({ operation: z.literal("list_tasks") }),
        z.object({
          operation: z.literal("create_task"),
          title: z.string().trim().min(1).max(191),
          detail: z.string().trim().min(1).max(12000),
        }),
      ]))
      .mutation(async ({ ctx, input }) => {
        // The server owns the user ID. The caller cannot select another account's workspace.
        if (input.operation === "list_tasks") {
          const tasks = await listWorkflowTasks(ctx.user.id);
          await createActivityEvent({
            userId: ctx.user.id,
            kind: "success",
            message: "Owner command completed: list tasks",
            metadata: JSON.stringify({ operation: input.operation, count: tasks.length }),
          });
          return { status: "completed" as const, operation: input.operation, tasks };
        }

        const task = await createWorkflowTask({
          userId: ctx.user.id,
          title: input.title,
          detail: input.detail,
          status: "pending",
          progress: 0,
          approvalRequired: 0,
        });
        await createActivityEvent({
          userId: ctx.user.id,
          kind: "success",
          message: `Owner command created task: ${input.title}`,
          metadata: JSON.stringify({ operation: input.operation, taskId: task.id }),
        });
        return { status: "completed" as const, operation: input.operation, task };
      }),
  }),

  finance: router({
    // Financial records and budget controls are private to the owner. No payment processor is invoked here.
    entries: adminProcedure.query(({ ctx }) => listFinanceEntries(ctx.user.id)),
    createEntry: adminProcedure
      .input(z.object({
        provider: z.string().trim().min(1).max(64),
        category: z.string().trim().min(1).max(64),
        description: z.string().trim().min(1).max(500),
        amountMinor: z.number().int().positive().max(2_000_000_000),
        currency: z.enum(["NGN", "USD", "EUR", "GBP"]).default("NGN"),
        status: z.enum(["planned", "due", "paid"]).default("planned"),
        dueAt: z.string().datetime().optional(),
        reference: z.string().trim().max(191).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const entry = await createFinanceEntry({
          userId: ctx.user.id,
          provider: input.provider,
          category: input.category,
          description: input.description,
          amountMinor: input.amountMinor,
          currency: input.currency,
          status: input.status,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          reference: input.reference ?? null,
          paidAt: input.status === "paid" ? new Date() : null,
        });
        await createActivityEvent({ userId: ctx.user.id, kind: "success", message: `Finance record added: ${input.provider} · ${input.currency} ${(input.amountMinor / 100).toFixed(2)}` });
        return entry;
      }),
    setEntryStatus: adminProcedure
      .input(z.object({ id: z.number().int().positive(), status: z.enum(["planned", "due", "paid", "cancelled"]) }))
      .mutation(async ({ ctx, input }) => {
        const entry = await updateFinanceEntryStatus(input.id, ctx.user.id, input.status);
        await createActivityEvent({ userId: ctx.user.id, kind: "success", message: `Finance record status updated: ${entry.provider} → ${input.status}` });
        return entry;
      }),
    budgets: adminProcedure.query(({ ctx }) => listFinanceBudgets(ctx.user.id)),
    saveBudget: adminProcedure
      .input(z.object({
        category: z.string().trim().min(1).max(64),
        monthlyLimitMinor: z.number().int().positive().max(2_000_000_000),
        currency: z.enum(["NGN", "USD", "EUR", "GBP"]).default("NGN"),
      }))
      .mutation(({ ctx, input }) => upsertFinanceBudget({ userId: ctx.user.id, ...input })),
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
