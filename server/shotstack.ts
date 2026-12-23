const SHOTSTACK_STAGE_URL = "https://api.shotstack.io/edit/stage";

export type ShotstackClip = { url: string; duration: number };
export type ShotstackAudioTrack = { url: string; start?: number; duration?: number; volume?: number };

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
  const apiKey = process.env.SHOTSTACK_API_KEY?.trim();
  if (!apiKey) throw new Error("Shotstack is not configured. Add SHOTSTACK_API_KEY to the server environment.");
  if (!input.clips.length || input.clips.length > 150) throw new Error("A render must contain between 1 and 150 video clips.");
  const totalDuration = input.clips.reduce((sum, clip) => sum + clip.duration, 0);
  if (!Number.isFinite(totalDuration) || totalDuration < 1 || totalDuration > 1800) {
    throw new Error("The assembled video must be between 1 second and 30 minutes.");
  }

  let cursor = 0;
  const clips = input.clips.map(clip => {
    if (!Number.isFinite(clip.duration) || clip.duration < 1 || clip.duration > 1800) {
      throw new Error("Each clip duration must be between 1 and 1,800 seconds.");
    }
    const src = validatePublicHttpsUrl(clip.url);
    const item = { asset: { type: "video", src }, start: cursor, length: clip.duration, fit: "cover" };
    cursor += clip.duration;
    return item;
  });

  const tracks: Array<Record<string, unknown>> = [{ clips }];
  const audioClips: Array<Record<string, unknown>> = [];
  for (const track of [input.voiceover, input.music]) {
    if (!track) continue;
    const src = validatePublicHttpsUrl(track.url);
    const start = Math.max(0, track.start ?? 0);
    const length = Math.min(track.duration ?? totalDuration, totalDuration - start);
    if (!Number.isFinite(length) || length <= 0) throw new Error("Audio duration must fit within the video timeline.");
    const volume = Math.min(1, Math.max(0, track.volume ?? 1));
    audioClips.push({ asset: { type: "audio", src }, start, length, volume });
  }
  if (audioClips.length) tracks.push({ clips: audioClips });

  const aspectRatio = input.aspectRatio;
  const response = await fetch(`${SHOTSTACK_STAGE_URL}/render`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "x-api-key": apiKey },
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      timeline: { background: "#000000", tracks },
      output: { format: "mp4", resolution: "hd", aspectRatio },
    }),
  });
  const body = await response.json().catch(() => ({})) as { response?: { id?: string }; message?: string; error?: string };
  if (!response.ok || !body.response?.id) {
    const detail = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : `Shotstack rejected the render (HTTP ${response.status}).`;
    throw new Error(detail);
  }
  return { renderId: body.response.id, durationSeconds: totalDuration, clipCount: input.clips.length };
}

export async function getShotstackRender(renderId: string) {
  const apiKey = process.env.SHOTSTACK_API_KEY?.trim();
  if (!apiKey) throw new Error("Shotstack is not configured.");
  const response = await fetch(`${SHOTSTACK_STAGE_URL}/render/${encodeURIComponent(renderId)}?data=false`, {
    headers: { accept: "application/json", "x-api-key": apiKey },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({})) as {
    response?: { status?: string; url?: string; error?: string; owner?: string; id?: string };
    message?: string;
  };
  if (!response.ok || !body.response) throw new Error(body.message || `Could not retrieve Shotstack render status (HTTP ${response.status}).`);
  return {
    status: body.response.status ?? "unknown",
    url: body.response.status === "done" ? body.response.url ?? null : null,
    error: body.response.status === "failed" ? body.response.error ?? "Shotstack render failed." : null,
  };
}
