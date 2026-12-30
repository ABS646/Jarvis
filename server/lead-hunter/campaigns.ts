import { listWorkflowTasks, updateWorkflowTask } from "../db";

export const CAMPAIGN_TITLE = "Lead Hunter restaurant campaign";
export const STOPPED_MESSAGE = "Stopped by you";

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
