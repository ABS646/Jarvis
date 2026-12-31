import { useEffect, useState } from "react";

type ChatVideoCardProps = {
  jobId: string;
  status?: string;
  error?: string | null;
  onRetry?: () => void;
};

export default function ChatVideoCard({ jobId, status, error, onRetry }: ChatVideoCardProps) {
  const [videoUrl, setVideoUrl] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);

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
          throw new Error(payload?.error || `Video download failed (HTTP ${response.status}).`);
        }
        const blob = await response.blob();
        if (!blob.size) throw new Error("The video provider returned an empty file.");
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

  if (status !== "completed") {
    const failed = ["failed", "cancelled", "expired"].includes(status ?? "");
    return <div className="chat-video-status" role={failed || error ? "alert" : "status"}>
      <strong>{failed ? "VIDEO GENERATION FAILED" : "PROCESSING VIDEO…"}</strong>
      <span>{error || (failed ? "The video provider could not complete this job." : "J.A.R.V.I.S is waiting for the video provider to finish.")}</span>
      <small>Job: {jobId}</small>
      {(failed || error) && <button type="button" className="secondary-action" onClick={() => onRetry?.()}>Retry status</button>}
    </div>;
  }

  return <div className="chat-video-status" role="status">
    <strong>VIDEO READY</strong>
    <small>Job: {jobId}</small>
    {videoUrl ? <>
      <video controls playsInline src={videoUrl} />
      <a href={videoUrl} download={`jarvis-${jobId}.mp4`}>Download video</a>
    </> : loading ? <span>Loading your generated video…</span> : null}
    {(loadError || error) && <span role="alert">{loadError || error}</span>}
    {loadError && <button type="button" className="secondary-action" onClick={() => { setVideoUrl(""); setAttempt(value => value + 1); }}>Retry</button>}
  </div>;
}
