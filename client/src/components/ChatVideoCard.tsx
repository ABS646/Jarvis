import { useEffect, useState } from "react";

type ChatVideoCardProps = {
  jobId: string;
  startedAt?: number | string | Date;
  status?: string;
  error?: string | null;
  onRetry?: () => void;
};

const EXPECTED_SECONDS = 180;

export default function ChatVideoCard({ jobId, startedAt, status, error, onRetry }: ChatVideoCardProps) {
  const [now, setNow] = useState(Date.now());
  const [videoUrl, setVideoUrl] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const encodedStarted = Number(jobId.match(/gen-vid-(\\d+)/)?.[1]) * 1000;
  const persistedStarted = startedAt instanceof Date ? startedAt.getTime() : typeof startedAt === "string" ? new Date(startedAt).getTime() : Number(startedAt);
  const started = encodedStarted || (Number.isFinite(persistedStarted) && persistedStarted > 0 ? persistedStarted : Date.now());

  useEffect(() => {
    if (status === "completed" || status === "failed" || status === "cancelled" || status === "expired") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  const elapsed = Math.max(0, (now - started) / 1000);
  const failed = ["failed", "cancelled", "expired"].includes(status ?? "");
  const completed = status === "completed";
  const percent = completed ? 100 : Math.max(1, Math.min(99, Math.floor((elapsed / EXPECTED_SECONDS) * 95)));
  const left = Math.max(0, Math.ceil(EXPECTED_SECONDS - elapsed));
  const minutes = Math.floor(left / 60);
  const seconds = left % 60;

  useEffect(() => {
    if (!completed) { setVideoUrl(""); setLoadError(""); return; }
    let cancelled = false;
    let objectUrl = "";
    const loadVideo = async () => {
      setLoading(true); setLoadError("");
      try {
        const token = window.localStorage.getItem("jarvis-supabase-access-token");
        if (!token) throw new Error("Please sign in again to load this video.");
        const response = await fetch(`/api/video/content?jobId=${encodeURIComponent(jobId)}`, { headers: { authorization: `Bearer ${token}` } });
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { error?: string } | null;
          throw new Error(payload?.error || `Video download failed (HTTP ${response.status}).`);
        }
        const blob = await response.blob();
        if (!blob.size) throw new Error("The video provider returned an empty file.");
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setVideoUrl(objectUrl);
      } catch (cause) {
        if (!cancelled) setLoadError(cause instanceof Error ? cause.message : "Could not load the generated video.");
      } finally { if (!cancelled) setLoading(false); }
    };
    void loadVideo();
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [jobId, completed, attempt]);

  if (failed) return <div className="chat-video-status" role="alert">
    <strong className="video-card-title">J.A.R.V.I.S video generation failed</strong>
    <span>{error || "The video provider could not complete this job."}</span>
    <button type="button" className="secondary-action" onClick={() => onRetry?.()}>Retry status</button>
  </div>;

  return <div className="chat-video-status" role="status" aria-live="polite">
    <strong className="video-card-title">J.A.R.V.I.S is generating your video</strong>
    <div className="video-card-percent">{percent}%</div>
    <div className="video-card-progress" role="progressbar" aria-label="Video generation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <i className="video-card-progress-fill" style={{ width: `${percent}%` }} />
    </div>
    {completed ? <strong className="video-card-complete">Complete</strong> : elapsed > EXPECTED_SECONDS
      ? <span className="video-card-eta">Almost done, taking a little longer</span>
      : <span className="video-card-eta">About {minutes} min {seconds} sec left</span>}
    {completed && (videoUrl ? <><video controls playsInline src={videoUrl} /><a href={videoUrl} download="jarvis-video.mp4">Download</a></> : loading ? <span>Loading your generated video…</span> : null)}
    {(loadError || (completed && error)) && <span role="alert">{loadError || error}</span>}
    {loadError && <button type="button" className="secondary-action" onClick={() => { setVideoUrl(""); setAttempt(value => value + 1); }}>Retry video</button>}
  </div>;
}
