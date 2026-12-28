const chatRequestsByUser = new Map<number, number[]>();

export function reserveChatRequest(userId: number, now = Date.now(), maxPerMinute = 12): boolean {
  const recent = (chatRequestsByUser.get(userId) ?? []).filter(timestamp => now - timestamp < 60_000);
  if (recent.length >= maxPerMinute) {
    chatRequestsByUser.set(userId, recent);
    return false;
  }
  recent.push(now);
  chatRequestsByUser.set(userId, recent);
  return true;
}
