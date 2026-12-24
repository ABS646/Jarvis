import { randomUUID } from "node:crypto";

const MAX_NARRATION_CHARACTERS = 10_000;
const MEDIA_BUCKET = "jarvis-media";

export function validateNarrationText(value: string): string {
  const text = value.trim();
  if (!text || text.length > MAX_NARRATION_CHARACTERS) {
    throw new Error(`Narration must contain between 1 and ${MAX_NARRATION_CHARACTERS} characters.`);
  }
  return text;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured on the server.`);
  return value;
}

/** Generate narration only after the caller has performed its explicit cost/usage confirmation. */
export async function generateNarrationAudio(input: {
  userId: number;
  text: string;
  voiceId?: string;
}): Promise<{ url: string; characterCount: number; expiresInSeconds: number }> {
  const text = validateNarrationText(input.text);
  if (!Number.isSafeInteger(input.userId) || input.userId <= 0) throw new Error("A valid account is required.");
  const apiKey = requiredEnv("ELEVENLABS_API_KEY");
  const voiceId = (input.voiceId || process.env.ELEVENLABS_VOICE_ID || "").trim();
  if (!voiceId || !/^[A-Za-z0-9_-]{8,80}$/.test(voiceId)) throw new Error("Set a valid ELEVENLABS_VOICE_ID in the server environment.");
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
  if (!supabaseUrl) throw new Error("SUPABASE_URL is not configured on the server.");
  const serviceKey = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");

  const speechResponse = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "content-type": "application/json", accept: "audio/mpeg" },
      redirect: "error",
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
    },
  );
  if (!speechResponse.ok) {
    const detail = (await speechResponse.text().catch(() => "")).slice(0, 500);
    throw new Error(`ElevenLabs narration failed (HTTP ${speechResponse.status}). ${detail}`);
  }
  const audio = new Uint8Array(await speechResponse.arrayBuffer());
  if (!audio.length || audio.length > 40 * 1024 * 1024) throw new Error("ElevenLabs returned an empty or oversized audio file.");

  // Keep the bucket private; Shotstack receives a time-limited signed URL.
  const bucketResponse = await fetch(`${supabaseUrl}/storage/v1/bucket`, {
    method: "POST",
    headers: { authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "content-type": "application/json" },
    body: JSON.stringify({ id: MEDIA_BUCKET, name: MEDIA_BUCKET, public: false, file_size_limit: 50 * 1024 * 1024, allowed_mime_types: ["audio/mpeg"] }),
  });
  if (!bucketResponse.ok && bucketResponse.status !== 409) {
    throw new Error("Supabase Storage bucket setup failed. Create the private jarvis-media bucket and retry.");
  }

  const objectPath = `users/${input.userId}/narration/${randomUUID()}.mp3`;
  const uploadResponse = await fetch(`${supabaseUrl}/storage/v1/object/${MEDIA_BUCKET}/${objectPath}`, {
    method: "POST",
    headers: { authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "content-type": "audio/mpeg", "x-upsert": "false" },
    body: Buffer.from(audio),
    signal: AbortSignal.timeout(60_000),
  });
  if (!uploadResponse.ok) throw new Error(`Narration upload failed (HTTP ${uploadResponse.status}). Check Supabase Storage configuration.`);

  const expiresInSeconds = 7 * 24 * 60 * 60;
  const signedResponse = await fetch(`${supabaseUrl}/storage/v1/object/sign/${MEDIA_BUCKET}/${objectPath}`, {
    method: "POST",
    headers: { authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "content-type": "application/json" },
    body: JSON.stringify({ expiresIn: expiresInSeconds }),
  });
  if (!signedResponse.ok) throw new Error("Narration was uploaded but a temporary render URL could not be created.");
  const signed = await signedResponse.json() as { signedURL?: string };
  if (!signed.signedURL) throw new Error("Supabase did not return a signed narration URL.");
  const url = signed.signedURL.startsWith("http") ? signed.signedURL : `${supabaseUrl}/storage/v1${signed.signedURL.startsWith("/") ? "" : "/"}${signed.signedURL}`;
  return { url, characterCount: text.length, expiresInSeconds };
}
