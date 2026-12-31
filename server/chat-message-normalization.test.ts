import { describe, expect, it } from "vitest";
import { normalizeChatHistory } from "./chat-message-normalization";

describe("normalizeChatHistory", () => {
  it("drops empty and whitespace-only historical messages without rejecting valid turns", () => {
    const result = normalizeChatHistory([
      { role: "assistant", content: "  " },
      { role: "user", content: "  keep this  " },
      { role: "assistant", content: "" },
      { role: "assistant", content: " valid reply " },
    ]);

    expect(result).toEqual([
      { role: "user", content: "keep this" },
      { role: "assistant", content: "valid reply" },
    ]);
  });

  it("truncates over-long history and keeps only the latest 24 non-empty messages", () => {
    const history = Array.from({ length: 26 }, (_, index) => ({
      role: index % 2 ? "assistant" as const : "user" as const,
      content: index === 25 ? "x".repeat(9000) : `message ${index}`,
    }));

    const result = normalizeChatHistory(history);

    expect(result).toHaveLength(24);
    expect(result[0].content).toBe("message 2");
    expect(result.at(-1)?.content).toHaveLength(6000);
  });
});
