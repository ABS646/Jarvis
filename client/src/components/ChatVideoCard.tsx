import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";

type ChatVideoCardProps = {
  jobId: string;
  startedAt?: number;
  submitting?: boolean;
};

const EXPECTED_SECONDS = 180;

export default function ChatVideoCard({ jobId, startedAt, submitting = false }: ChatVideoCardProps) {
  const statusQuery = trpc.video.status.useQuery({ jobId }, {
    enabled: Boolean(jobId) && !submitting,
    refetchInterval: query => ["completed", "failed", "cancelled", "expired"].includes(query.state.data?.status ?? "") ? false : 10000,
    retry: false,
  });
  const status = submitting ? "submitting" : statusQuery.data?.status ?? "pending";
  const error = "J.A.R.V.I.S could not complete this video. Please try again later.";
  const [now, setNow] = useState(Date.now());
  const [videoUrl, setVideoUrl] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const started = startedAt ?? (Number(jobId.match(/gen-vid-(\d+)/)?.[1]) * 1000 || Date.now());

  useEffect(() => {
    if (status === "completed" || ["failed", "cancelled", "expired"].includes(status ?? "")) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  const elapsed = Math.max(0, (now - started) / 1000);
  const percent = submitting ? 0 : status === "completed" ? 100 : Math.max(1, Math.min(99, Math.floor((elapsed / EXPECTED_SECONDS) * 95)));
  const left = Math.max(0, Math.ceil(EXPECTED_SECONDS - elapsed));
  const failed = ["failed", "cancelled", "expired"].includes(status ?? "");

  useEffect(() => {
    if (status !== "completed") {
      setVideoUrl("");
      setLoadError("");
      return;
    }

    let cancelled = false;
    let objectUrl = "";
    const loadVideo = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const token = window.localStorage.getItem("jarvis-supabase-access-token");
        if (!token) throw new Error("Please sign in again to load this video.");
        const response = await fetch(`/api/video/content?jobId=${encodeURIComponent(jobId)}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null) as { error?: string } | null;
          throw new Error("J.A.R.V.I.S could not load this video. Please try again.");
        }
        const blob = await response.blob();
        if (!blob.size) throw new Error("The video file is not ready yet.");
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setVideoUrl(objectUrl);
      } catch (cause) {
        if (!cancelled) setLoadError(cause instanceof Error ? cause.message : "Could not load the generated video.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadVideo();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [jobId, status, attempt]);

  if (failed) {
    return <div className="chat-video-status chat-video-progress-card" role="alert">
      <strong>VIDEO GENERATION FAILED</strong>
      <span>{error || "J.A.R.V.I.S could not complete this video."}</span>

    </div>;
  }

  return <div className="chat-video-status chat-video-progress-card" role={status === "completed" ? "status" : "progressbar"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
    <strong className="chat-video-progress-title">{status === "completed" ? "J.A.R.V.I.S · VIDEO COMPLETE" : submitting ? "J.A.R.V.I.S · PREPARING VIDEO" : "J.A.R.V.I.S is generating your video"}</strong>
    <div className="chat-video-progress-number">{percent}%</div>
    <div className="chat-video-progress-track" aria-hidden="true">
      <div className="chat-video-progress-fill" style={{ width: `${percent}%` }} />
    </div>
    {submitting ? <span>Checking provider support and preparing your request…</span> : status === "completed" ? <span className="chat-video-complete-label">Complete</span> : elapsed > EXPECTED_SECONDS
      ? <span>Almost done, taking a little longer</span>
      : <span>About {Math.floor(left / 60)} min {left % 60} sec left</span>}
    {status === "completed" && (videoUrl ? <>
      <video controls playsInline src={videoUrl} />
      <a className="chat-video-download" href={videoUrl} download="jarvis-video.mp4">Download video</a>
    </> : loading ? <span>Preparing your video player…</span> : null)}
    {loadError && <span role="alert">J.A.R.V.I.S could not load this video. Please try again.</span>}
    {loadError && <button type="button" className="secondary-action" onClick={() => { setVideoUrl(""); setAttempt(value => value + 1); }}>Retry video load</button>}
  </div>;
}
