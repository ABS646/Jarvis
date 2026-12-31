import { describe, expect, it } from "vitest";
import { assertExecutableAgentPlan, assertVerifiedAgentSteps, selectReadOnlyFallbackStep } from "./agent-runner";

describe("agent safe fallback selection", () => {
  it("selects a different read-only tool after a failure", () => {
    const steps = [
      { toolName: "knowledge.search", title: "Repeat search" },
      { toolName: "gmail.get_message", title: "Read matching email" },
      { toolName: "gmail.send_message", title: "Send email" },
    ];
    expect(selectReadOnlyFallbackStep(steps, "knowledge.search")).toEqual(steps[1]);
  });

  it("never selects external writes or the failed tool", () => {
    const steps = [
      { toolName: "github.create_issue" },
      { toolName: "gmail.send_message" },
      { toolName: "workflow.create_task" },
      { toolName: "browser.extract_page" },
    ];
    expect(selectReadOnlyFallbackStep(steps, "browser.extract_page")).toBeNull();
  });
});

describe("agent completion verification", () => {
  it("rejects empty plans instead of reporting a false success", () => {
    expect(() => assertExecutableAgentPlan([])).toThrow(/no executable steps/i);
  });

  it("requires every persisted step to be completed before final summary", () => {
    expect(assertVerifiedAgentSteps([{ status: "completed" }, { status: "completed" }])).toHaveLength(2);
    expect(() => assertVerifiedAgentSteps([])).toThrow(/lack a completed execution record/i);
    expect(() => assertVerifiedAgentSteps([{ status: "completed" }, { status: "failed" }])).toThrow(/lack a completed execution record/i);
  });
});
