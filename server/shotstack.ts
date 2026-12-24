const SHOTSTACK_MAX_VIDEO_SECONDS = 600;

export type ShotstackClip = { url: string; duration: number };
export type ShotstackAudioTrack = { url: string; start?: number; duration?: number; volume?: number };

function getShotstackConfig(environment?: "production" | "sandbox") {
  const isProduction = environment ? environment === "production" : process.env.VERCEL_ENV === "production" ||
    (!process.env.VERCEL_ENV && process.env.NODE_ENV === "production");
  const apiKey = (isProduction
    ? process.env.SHOTSTACK_PRODUCTION_API_KEY
    : process.env.SHOTSTACK_API_KEY)?.trim();
  if (!apiKey) {
    throw new Error(isProduction
      ? "Shotstack Production is not configured. Add SHOTSTACK_PRODUCTION_API_KEY to the Production environment."
      : "Shotstack Sandbox is not configured. Add SHOTSTACK_API_KEY to the Preview or development environment.");
  }
  return {
    apiKey,
    environment: isProduction ? "production" as const : "sandbox" as const,
    apiUrl: isProduction ? "https://api.shotstack.io/edit/v1" : "https://api.shotstack.io/edit/stage",
  };
}

function validatePublicHttpsUrl(value: string) {
  let parsed: URL;
  try { parsed = new URL(value); } catch { throw new Error("Every media URL must be a valid public HTTPS URL."); }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:" || parsed.username || parsed.password ||
      host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
      /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) || host === "::1" || host.startsWith("fc") || host.startsWith("fd")) {
    throw new Error("Media URLs must use public HTTPS hosts.");
  }
  return parsed.toString();
}

export async function createShotstackRender(input: {
  clips: ShotstackClip[];
  aspectRatio: "16:9" | "9:16" | "1:1";
  voiceover?: ShotstackAudioTrack;
  music?: ShotstackAudioTrack;
}) {
  const config = getShotstackConfig();
  if (!input.clips.length || input.clips.length > 150) throw new Error("A render must contain between 1 and 150 video clips.");
  const totalDuration = input.clips.reduce((sum, clip) => sum + clip.duration, 0);
  if (!Number.isFinite(totalDuration) || totalDuration < 1 || totalDuration > SHOTSTACK_MAX_VIDEO_SECONDS) {
    throw new Error("The complete video must be between 1 second and 10 minutes. Longer videos are not supported.");
  }

  let cursor = 0;
  const clips = input.clips.map(clip => {
    if (!Number.isFinite(clip.duration) || clip.duration < 1 || clip.duration > SHOTSTACK_MAX_VIDEO_SECONDS) {
      throw new Error("Each clip duration must be between 1 second and 10 minutes.");
    }
    const src = validatePublicHttpsUrl(clip.url);
    const item = { asset: { type: "video", src }, start: cursor, length: clip.duration, fit: "cover" };
    cursor += clip.duration;
    return item;
  });

  const tracks: Array<Record<string, unknown>> = [{ clips }];
  for (const track of [input.voiceover, input.music]) {
    if (!track) continue;
    const src = validatePublicHttpsUrl(track.url);
    const start = Math.max(0, track.start ?? 0);
    const length = Math.min(track.duration ?? totalDuration, totalDuration - start);
    if (!Number.isFinite(length) || length <= 0) throw new Error("Audio duration must fit within the video timeline.");
    const volume = Math.min(1, Math.max(0, track.volume ?? 1));
    tracks.push({ clips: [{ asset: { type: "audio", src }, start, length, volume }] });
  }

  const response = await fetch(config.apiUrl + "/render", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "x-api-key": config.apiKey },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      timeline: { background: "#000000", tracks },
      output: { format: "mp4", resolution: "hd", aspectRatio: input.aspectRatio },
    }),
  });
  const body = await response.json().catch(() => ({})) as { response?: { id?: string }; message?: string; error?: string };
  if (!response.ok || !body.response?.id) {
    const detail = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : "Shotstack rejected the render (HTTP " + response.status + ").";
    throw new Error(detail);
  }
  return { renderId: body.response.id, durationSeconds: totalDuration, clipCount: input.clips.length, environment: config.environment };
}

export async function getShotstackRender(renderId: string, environment?: "production" | "sandbox") {
  const config = getShotstackConfig(environment);
  const response = await fetch(config.apiUrl + "/render/" + encodeURIComponent(renderId) + "?data=false", {
    headers: { accept: "application/json", "x-api-key": config.apiKey },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({})) as {
    response?: { status?: string; url?: string; error?: string; owner?: string; id?: string };
    message?: string;
  };
  if (!response.ok || !body.response) throw new Error(body.message || "Could not retrieve Shotstack render status (HTTP " + response.status + ").");
  return {
    status: body.response.status ?? "unknown",
    url: body.response.status === "done" ? body.response.url ?? null : null,
    error: body.response.status === "failed" ? body.response.error ?? "Shotstack render failed." : null,
    environment: config.environment,
  };
}
