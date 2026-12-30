import { listWorkflowTasks, updateWorkflowTask } from "../db";

export const CAMPAIGN_TITLE = "Lead Hunter restaurant campaign";
export const LEAD_OUTREACH_CHANNELS = ["email"] as const;
export const STOPPED_MESSAGE = "Stopped by you";

/** Only treat an unambiguous user cancellation request as permission to stop a campaign. */
export function hasExplicitLeadStopIntent(message: string) {
  const text = message.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  // Continuation language must never authorize cancellation. Do not block words
  // like "search" here: they are valid targets in explicit "cancel the search" requests.
  if (/\b(continue|resume|keep going|carry on|restart)\b/.test(text)) return false;
  return /\b(stop|cancel|halt|pause|abort)\b.{0,35}\b(lead hunter|lead search|campaign|search|it|this)\b/.test(text) ||
    /\b(lead hunter|lead search|campaign|search)\b.{0,35}\b(stop|cancel|halt|pause|abort)\b/.test(text) ||
    /\b(do not|dont|don't)\s+(continue|keep going)\b/.test(text);
}

/** Server-side owner identity check for privileged Lead Hunter tools. */
export function isLeadHunterOwner(user: { role?: string | null; email?: string | null }, adminEmail: string) {
  const configuredOwner = adminEmail.trim().toLowerCase();
  return user.role === "admin" && configuredOwner.length > 0 &&
    user.email?.trim().toLowerCase() === configuredOwner;
}

/** Detect a direct request for persisted Lead Hunter campaign progress. */
export function hasLeadCampaignStatusIntent(message: string) {
  const text = message.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  return (/\b(lead hunter|lead search|campaign)\b/.test(text) || /\b(how many leads|leads found|leads saved|lead count)\b/.test(text)) &&
    /\b(status|progress|how many|found|results|searching|running|complete|completed)\b/.test(text);
}

export async function stopActiveCampaigns(userId: number) {
  const tasks = await listWorkflowTasks(userId);
  const active = tasks.filter(task => task.title === CAMPAIGN_TITLE && (task.status === "pending" || task.status === "running"));
  for (const task of active) await updateWorkflowTask(task.id, userId, { status: "failed", error: STOPPED_MESSAGE });
  return active.length;
}

export async function isCampaignStopped(userId: number, taskId: number) {
  const task = (await listWorkflowTasks(userId)).find(item => item.id === taskId);
  return !task || task.error === STOPPED_MESSAGE;
}
