export type PlannedScene = {
  title: string;
  caption: string;
  visual: string;
  accent: string;
  durationSeconds: number;
};

export type VideoScenePlan = {
  title: string;
  summary: string;
  scenes: PlannedScene[];
  durationSeconds: number;
};

/** Normalize model-proposed timings without allowing negative or zero-length scenes. */
export function normalizeSceneDurations(
  scenes: PlannedScene[],
  requestedSeconds: number,
): PlannedScene[] {
  if (!Number.isInteger(requestedSeconds) || requestedSeconds < 4 || requestedSeconds > 600) {
    throw new Error("Video duration must be between 4 and 600 seconds.");
  }
  if (!Array.isArray(scenes) || scenes.length < 2 || scenes.length > 20 || scenes.length > requestedSeconds) {
    throw new Error("A video plan must contain 2–20 scenes and at least one second per scene.");
  }
  const weights = scenes.map(scene => scene.durationSeconds);
  if (weights.some(value => !Number.isFinite(value) || value <= 0)) {
    throw new Error("Every scene must have a positive finite duration.");
  }
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) throw new Error("Scene timing is invalid.");

  const exact = weights.map(value => value * requestedSeconds / total);
  const durations = exact.map(Math.floor);
  let remainder = requestedSeconds - durations.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < remainder; i += 1) durations[order[i].index] += 1;

  // If a very small scene rounded to zero, borrow from the largest scene.
  for (let i = 0; i < durations.length; i += 1) {
    if (durations[i] > 0) continue;
    const donor = durations.reduce((best, value, index) =>
      value > 1 && (best < 0 || value > durations[best]) ? index : best, -1);
    if (donor < 0) throw new Error("Could not allocate a positive duration to every scene.");
    durations[donor] -= 1;
    durations[i] = 1;
  }
  if (durations.reduce((sum, value) => sum + value, 0) !== requestedSeconds ||
      durations.some(value => !Number.isInteger(value) || value < 1)) {
    throw new Error("Scene timings could not be normalized safely.");
  }
  return scenes.map((scene, index) => ({ ...scene, durationSeconds: durations[index] }));
}

/** Split scenes into provider-sized jobs while preserving exact total duration. */
export function splitSceneForProvider<T extends { durationSeconds: number }>(
  scene: T,
  maxSeconds = 30,
): Array<T & { part: number; parts: number }> {
  if (!Number.isInteger(maxSeconds) || maxSeconds < 1 || maxSeconds > 600) {
    throw new Error("Provider clip limit must be between 1 and 600 seconds.");
  }
  if (!Number.isInteger(scene.durationSeconds) || scene.durationSeconds < 1 || scene.durationSeconds > 600) {
    throw new Error("Scene duration must be a positive whole number no greater than 600 seconds.");
  }
  const parts = Math.ceil(scene.durationSeconds / maxSeconds);
  let remaining = scene.durationSeconds;
  return Array.from({ length: parts }, (_, index) => {
    const durationSeconds = Math.min(maxSeconds, remaining);
    remaining -= durationSeconds;
    return { ...scene, durationSeconds, part: index + 1, parts };
  });
}

export function validatePublicMediaUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Media URL must be a valid public HTTPS URL."); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password ||
      host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      host === "::1" || host.startsWith("127.") || host.startsWith("10.") ||
      host.startsWith("192.168.") || host.startsWith("169.254.") ||
      host.startsWith("fc") || host.startsWith("fd")) {
    throw new Error("Media URL must use a public HTTPS host.");
  }
  return url.toString();
}
