import { z } from "zod";
import {
  createWorkflowTaskFromAgentStep,
  listWorkflowTasks,
  searchKnowledgeChunks,
} from "./db";

export type AgentToolContext = { userId: number; stepId: number };
type AgentToolDefinition = {
  description: string;
  approval: "not_required" | "required";
  validate: (input: unknown) => Record<string, unknown>;
  execute: (input: Record<string, unknown>, context: AgentToolContext) => Promise<unknown>;
};

const searchInput = z.object({ query: z.string().trim().min(2).max(500) }).strict();
const listTasksInput = z.object({}).strict();
const createTaskInput = z.object({
  title: z.string().trim().min(1).max(191),
  detail: z.string().trim().min(1).max(12000),
}).strict();

export const agentToolRegistry = {
  "knowledge.search": {
    description: "Search the authenticated user's private Knowledge Base. Input: {query:string}. Read-only.",
    approval: "not_required",
    validate: (input: unknown) => searchInput.parse(input),
    execute: async (input: Record<string, unknown>, context: AgentToolContext) => {
      const matches = await searchKnowledgeChunks(context.userId, String(input.query));
      return {
        count: matches.length,
        sources: matches.map(match => ({ title: match.title, content: match.content.slice(0, 5000) })),
      };
    },
  },
  "workflow.list_tasks": {
    description: "List tasks in the authenticated user's private workspace. Input: {}. Read-only.",
    approval: "not_required",
    validate: (input: unknown) => listTasksInput.parse(input),
    execute: async (_input: Record<string, unknown>, context: AgentToolContext) => {
      const tasks = await listWorkflowTasks(context.userId);
      return tasks.map(task => ({
        id: task.id, title: task.title, detail: task.detail.slice(0, 1200),
        status: task.status, progress: task.progress, updatedAt: task.updatedAt,
      }));
    },
  },
  "workflow.create_task": {
    description: "Create an internal task in the authenticated user's private workspace. Input: {title:string,detail:string}. Idempotent per agent step.",
    approval: "required",
    validate: (input: unknown) => createTaskInput.parse(input),
    execute: async (input: Record<string, unknown>, context: AgentToolContext) =>
      createWorkflowTaskFromAgentStep({
        userId: context.userId,
        agentRunStepId: context.stepId,
        title: String(input.title),
        detail: String(input.detail),
      }),
  },
} satisfies Record<string, AgentToolDefinition>;

export type AgentToolName = keyof typeof agentToolRegistry;
export function agentToolRequiresApproval(name: string) {
  const tool = agentToolRegistry[name as AgentToolName];
  if (!tool) throw new Error("Tool is not registered: " + name);
  return tool.approval === "required";
}
export const agentToolNames = Object.keys(agentToolRegistry) as AgentToolName[];

export async function executeAgentTool(name: string, input: unknown, context: AgentToolContext) {
  const tool = agentToolRegistry[name as AgentToolName];
  if (!tool) throw new Error("Tool is not registered: " + name);
  const validatedInput = tool.validate(input);
  return tool.execute(validatedInput, context);
}
