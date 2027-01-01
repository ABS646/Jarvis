export type ChatHistoryMessage = { role: "user" | "assistant"; content: string };

export function normalizeChatHistory(messages: ChatHistoryMessage[]): ChatHistoryMessage[] {
  return messages
    .map(message => ({ role: message.role, content: message.content.trim().slice(0, 6000) }))
    .filter(message => message.content.length > 0)
    .slice(-24);
}
