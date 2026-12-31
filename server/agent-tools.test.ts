import { describe, expect, it } from "vitest";
import { agentToolNames, agentToolRequiresApproval } from "./agent-tools";

describe("Gmail tools are registered for agent model planning", () => {
  it("exposes the authenticated mailbox read and draft tools", () => {
    expect(agentToolNames).toEqual(expect.arrayContaining([
      "gmail.search_messages",
      "gmail.get_message",
      "gmail.create_draft",
    ]));
    expect(agentToolRequiresApproval("gmail.search_messages")).toBe(false);
    expect(agentToolRequiresApproval("gmail.get_message")).toBe(false);
    expect(agentToolRequiresApproval("gmail.create_draft")).toBe(false);
  });

  it("requires explicit approval for Gmail sends and replies", () => {
    expect(agentToolNames).toEqual(expect.arrayContaining([
      "gmail.send_message",
      "gmail.reply_message",
    ]));
    expect(agentToolRequiresApproval("gmail.send_message")).toBe(true);
    expect(agentToolRequiresApproval("gmail.reply_message")).toBe(true);
  });

  it("rejects unregistered tool names", () => {
    expect(() => agentToolRequiresApproval("whatsapp.send_message")).toThrow("Tool is not registered");
  });
});
